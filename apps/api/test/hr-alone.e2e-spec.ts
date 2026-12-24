import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { generateSync } from 'otplib';
import request = require('supertest');
import { MailService } from '../src/common/mail/mail.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { InviteService } from '../src/modules/auth/invite.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
const PASSWORD = 'Works-for-hr-1';

/** Somebody who works for HR alone, from the Owner's invitation to the last day, over HTTP on a real database. */
describe('HR role: HR alone (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  /** The link of the last invitation to an address, as the mail has it. */
  const links = new Map<string, string>();
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ MFA_REQUIRED_ROLES: '', APP_BASE_URL: 'http://localhost:5173' })) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const mail = app.get(MailService);
    jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
    jest.spyOn(mail, 'sendPlatformMail').mockImplementation(async ({ to, text }) => {
      const token = /invite\/accept\?token=([\w%.-]+)/.exec(text)?.[1];
      if (token) links.set(to, decodeURIComponent(token));
      return undefined as never;
    });
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await switchHr(true);
    await openHr(prisma, owner.user.id);
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  const switchHr = (on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-office', on);
  const newEmail = () => `alone-${randomUUID().slice(0, 8)}@e2e.local`;

  async function call(token: string | null, method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set(token ? { Authorization: `Bearer ${token}` } : {});
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const invite = (status: number, body: Json) => call(owner.token, 'post', '/hr-roles/invitations', status, { employeeId: null, ...body });
  const employee = (name: string, extra: Json = {}) => prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: `HA-${randomUUID().slice(0, 6)}`, name, ...extra } });
  const accept = (email: string, status = 201, token = links.get(email)) => call(null, 'post', '/auth/invite/accept', status, { token, name: 'Meena HR', password: PASSWORD });
  const place = (userId: string) => prisma.companyMembership.findUniqueOrThrow({ where: { userId_companyId: { userId, companyId: owner.companyId } }, include: { role: true } });

  /** Invited, joined with a password of their own, two-step on, and signed in with it once more. */
  async function hrAlone(employeeId: string | null = null) {
    const email = newEmail();
    await invite(201, { email, employeeId });
    const joined = await accept(email);
    expect(await call(joined.accessToken, 'get', '/employees', 403)).toMatchObject({ code: 'HR_TWO_STEP_REQUIRED' });
    const { manualCode, challengeToken } = await call(joined.accessToken, 'post', '/auth/mfa/settings/enroll/start', 201, {});
    await call(joined.accessToken, 'post', '/auth/mfa/settings/enroll/verify', 201, { token: challengeToken, code: generateSync({ secret: manualCode }) });
    const second = await call(null, 'post', '/auth/mobile/login', 201, { email, password: PASSWORD });
    const { accessToken } = await call(null, 'post', '/auth/mobile/mfa/login/verify', 201, { challengeToken: second.challengeToken, code: generateSync({ secret: manualCode }) });
    return { id: joined.user.id as string, email, token: accessToken as string };
  }

  it('is invited by the Owner, takes no paid place, and opens HR and nothing else', async () => {
    if (!E2E_DB_ENABLED) return;
    // Every paid place of the plan (PLUS: six) is taken.
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    for (let i = 0; i < 5; i++) await prisma.user.create({ data: { name: `Seller ${i}`, email: newEmail(), passwordHash: 'x', roleId, shopId: owner.shopId } });
    expect((await call(owner.token, 'post', '/users', 403, { name: 'One more', email: newEmail(), password: 'Too-many-123', roleId: 'SALES', shopId: owner.shopId })).message).toContain('up to 6 users');
    const hr = await hrAlone();
    expect(await place(hr.id)).toMatchObject({ isHr: true, status: 'ACTIVE', defaultShopId: owner.shopId, role: { name: 'STAFF' } });

    for (const path of ['/employees', '/employees/shops', '/payroll/runs', '/hr-history', '/staff-logins', '/hr-setup/available', '/me/config', '/notifications', '/notifications/unread/count', '/auth/account-security', '/auth/sessions']) {
      await call(hr.token, 'get', path, 200);
    }
    expect(await call(hr.token, 'get', '/auth/me', 200)).toMatchObject({ role: 'STAFF', isHr: true });
    for (const path of ['/products', '/shops', '/users', '/sales-orders', '/billing/subscription']) expect(await call(hr.token, 'get', path, 403)).toMatchObject({ code: 'STAFF_NOT_ALLOWED' });
    expect(await call(hr.token, 'get', '/hr-roles', 403)).toMatchObject({ code: 'OWNER_ONLY' });
  });

  it('works for every shop of the company, and for none of another one', async () => {
    if (!E2E_DB_ENABLED) return;
    const tag = randomUUID().slice(0, 6);
    const shop = (companyId: string, name: string) => prisma.shop.create({ data: { companyId, shopNumber: `HA-${tag}-${name}`, shopName: name, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ha-${tag}-${name}@e2e.local` } });
    const second = await shop(owner.companyId, 'Second');
    const mine = owner;
    const other = await seedWorkflowMasterData(app);
    owner = mine;
    const hr = await hrAlone();
    expect((await call(hr.token, 'get', '/employees/shops', 200)).map((row: Json) => row.id).sort()).toEqual([owner.shopId, second.id].sort());
    const person = await call(hr.token, 'post', '/employees', 201, { name: 'In the second', employeeCode: `H-${tag}`, shopId: second.id });
    expect(await call(hr.token, 'get', `/employees?shopId=${second.id}`, 200).then((rows) => (Array.isArray(rows) ? rows : rows.data).map((row: Json) => row.id))).toEqual([person.id]);
    await call(hr.token, 'post', '/employees', 403, { name: 'Elsewhere', employeeCode: `X-${tag}`, shopId: other.shopId });
  });

  it('is asked by email only, with a fresh code, and once at a time', async () => {
    if (!E2E_DB_ENABLED) return;
    const email = newEmail();
    const first = await invite(201, { email, name: 'Meena' });
    const old = links.get(email);
    const again = await invite(201, { email });
    expect(links.get(email)).not.toBe(old);
    await accept(email, 400, old);
    const { invitations } = await call(owner.token, 'get', '/hr-roles', 200);
    expect(invitations.map((row: Json) => [row.id, row.email])).toEqual([[again.id, email]]);
    expect(first.id).not.toBe(again.id);
    expect(await call(null, 'get', `/auth/invite?token=${encodeURIComponent(links.get(email)!)}`, 200)).toMatchObject({ roleName: 'HR', accountExists: false });

    await call(owner.token, 'delete', `/hr-roles/invitations/${again.id}`, 200);
    await accept(email, 400);
    await call(owner.token, 'delete', `/hr-roles/invitations/${again.id}`, 409);

    await prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt: null } });
    expect(await invite(403, { email })).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    await openHr(prisma, owner.user.id);
    await switchHr(false);
    expect(await invite(403, { email })).toMatchObject({ code: 'HR_NOT_AVAILABLE' });
  });

  it('is somebody without a login here; checked again when they accept', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await invite(409, { email: owner.user.email })).toMatchObject({ code: 'ALREADY_MEMBER' });

    // An account of another company, which joins by signing in.
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    const account = async () => prisma.user.create({ data: { name: 'Elsewhere', email: newEmail(), passwordHash: await bcrypt.hash('x', 4), roleId } });
    const [late, fine] = [await account(), await account()];
    for (const { email } of [late, fine]) await invite(201, { email });
    for (const { id } of [late, fine]) await prisma.user.update({ where: { id }, data: { onboardingStage: 'PLAN' } });
    // In the meantime one of them got a login here.
    await prisma.companyMembership.create({ data: { userId: late.id, companyId: owner.companyId, roleId, defaultShopId: owner.shopId } });
    const join = ({ id, email }: { id: string; email: string }) => app.get(InviteService, { strict: false }).joinSignedIn(links.get(email)!, { id, email });
    await expect(join(late)).rejects.toMatchObject({ response: { code: 'ALREADY_MEMBER' } });
    expect(await place(late.id)).toMatchObject({ isHr: false, role: { name: 'SALES' } });
    // They left again: the old link does not bring them back.
    await prisma.companyMembership.updateMany({ where: { userId: late.id }, data: { status: 'REMOVED', removedAt: new Date() } });
    await expect(join(late)).rejects.toThrow('has ended');
    await join(fine);
    expect(await place(fine.id)).toMatchObject({ isHr: true, role: { name: 'STAFF' } });
  });

  it('does not start when the Owner who asked is none any more', async () => {
    if (!E2E_DB_ENABLED) return;
    const email = newEmail();
    await invite(201, { email });
    const { id: adminRole } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
    await prisma.companyMembership.updateMany({ where: { userId: owner.user.id, companyId: owner.companyId }, data: { roleId: adminRole } });
    expect((await accept(email, 400)).message).toContain('has ended');
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it('does not start for somebody who has left, and ends by itself for somebody who leaves', async () => {
    if (!E2E_DB_ENABLED) return;
    await app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-people', true);
    const day = (offset: number) => new Date(new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10));
    const [gone, leaving] = [await employee('Gone', { status: 'EXITED', exitDate: day(-3) }), await employee('Leaving')];
    expect(await invite(400, { email: newEmail(), employeeId: gone.id })).toMatchObject({ code: 'HAS_LEFT' });

    const email = newEmail();
    await invite(201, { email, employeeId: leaving.id });
    await prisma.employee.update({ where: { id: leaving.id }, data: { status: 'EXITED', exitDate: day(-3) } });
    expect((await accept(email, 400)).message).toContain('has ended');
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    await prisma.employee.update({ where: { id: leaving.id }, data: { status: 'ON_NOTICE', exitDate: day(3) } });
    const joined = await accept(email);
    const { workEndedAt, sendsUntil } = await place(joined.user.id);
    expect([workEndedAt, sendsUntil].map((moment) => moment! > new Date())).toEqual([true, true]);

    // Without the job history nothing of this changes.
    await app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-people', false);
    await invite(201, { email: newEmail(), employeeId: gone.id });
  });

  it('ends with the HR role; with a login for the HR app the person stays staff', async () => {
    if (!E2E_DB_ENABLED) return;
    const hr = await hrAlone();
    await call(owner.token, 'post', `/hr-roles/${hr.id}/take`, 200);
    expect(await place(hr.id)).toMatchObject({ status: 'REMOVED', isHr: false });
    await call(hr.token, 'get', '/employees', 401);

    const second = await hrAlone();
    const { id: employeeId } = await employee('Meena', { userId: second.id });
    await prisma.staffLogin.create({ data: { companyId: owner.companyId, employeeId, phoneE164: `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`, userId: second.id, invitedById: owner.user.id, joinedAt: new Date(), expiresAt: new Date() } });
    // Starting the phone login again would end the HR role with it, so that goes first.
    expect((await call(owner.token, 'post', `/staff-logins/${employeeId}/reset`, 409)).message).toContain('Take the HR role away first');
    await call(owner.token, 'post', `/hr-roles/${second.id}/take`, 200);
    expect(await place(second.id)).toMatchObject({ status: 'ACTIVE', isHr: false });
    expect(await call(second.token, 'get', '/employees', 403)).toMatchObject({ code: 'STAFF_NOT_ALLOWED' });

    const lines = await call(owner.token, 'get', '/hr-history?kind=rights', 200).then((rows) => (Array.isArray(rows) ? rows : rows.data));
    expect(lines.map((line: Json) => line.action)).toEqual(['HR_TAKEN', 'HR_JOINED', 'HR_INVITED', 'HR_TAKEN', 'HR_JOINED', 'HR_INVITED']);
    // By name, although the first one has no login here any more.
    expect(lines.slice(3, 5).map((line: Json) => [line.by, line.changes[0].to])).toEqual([[expect.any(String), 'Meena HR'], ['Meena HR', 'Meena HR']]);
  });

  it('can be invited again after the HR role was taken, and accepts with the same password', async () => {
    if (!E2E_DB_ENABLED) return;
    const hr = await hrAlone();
    await call(owner.token, 'post', `/hr-roles/${hr.id}/take`, 200);
    await invite(201, { email: hr.email });
    const join = (status: number, password = PASSWORD) => call(null, 'post', '/auth/invite/join-with-password', status, { token: links.get(hr.email), password });
    await join(401, 'Not-the-password-1');
    expect(await place(hr.id)).toMatchObject({ status: 'REMOVED' });
    // It opens no session: the sign-in after it asks for the second step as always.
    expect(await join(201)).toEqual({ joined: true });
    expect(await place(hr.id)).toMatchObject({ status: 'ACTIVE', isHr: true, role: { name: 'STAFF' } });
    expect(await call(null, 'post', '/auth/mobile/login', 201, { email: hr.email, password: PASSWORD })).toMatchObject({ mfaRequired: true });
    await join(400);
  });

  it('never changes their own pay, whichever login their staff record has', async () => {
    if (!E2E_DB_ENABLED) return;
    const [own, colleague] = [await employee('Meena'), await employee('Colleague')];
    await call(owner.token, 'post', '/hr-roles/invitations', 400, { email: newEmail() });
    await invite(400, { email: newEmail(), employeeId: randomUUID() });
    const hr = await hrAlone(own.id);
    // So the website knows it before they press anything.
    expect(await call(hr.token, 'get', '/auth/hr-access', 200)).toMatchObject({ applies: true, ownEmployeeId: own.id });
    expect(await call(owner.token, 'get', '/auth/hr-access', 200)).toMatchObject({ ownEmployeeId: null });
    // Of everybody else it is the one that is linked to their login.
    await prisma.employee.update({ where: { id: colleague.id }, data: { userId: owner.user.id } });
    expect(await call(owner.token, 'get', '/auth/hr-access', 200)).toMatchObject({ ownEmployeeId: colleague.id });
    await prisma.employee.update({ where: { id: colleague.id }, data: { userId: null } });
    expect(await call(hr.token, 'patch', `/employees/${own.id}`, 403, { basicSalary: 90000 })).toMatchObject({ code: 'OWN_RECORD' });
    await call(hr.token, 'patch', `/employees/${colleague.id}`, 200, { basicSalary: 30000 });
    // Nor do they let themselves into the phone app.
    await app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-app-logins', true);
    const { results } = await call(hr.token, 'post', '/staff-logins/invite', 200, { employeeIds: [own.id] });
    expect(results).toMatchObject([{ result: 'NOT_INVITED', reason: 'OWN_RECORD' }]);
    // The same on the Users page, for an Admin who came from HR and whose other login the Owner had paused.
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.STAFF } });
    const other = await prisma.user.create({ data: { name: 'Meena', email: `${randomUUID()}@no-email.invalid`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.employee.update({ where: { id: own.id }, data: { userId: other.id } });
    await prisma.companyMembership.updateMany({ where: { userId: other.id }, data: { status: 'SUSPENDED' } });
    await call(owner.token, 'patch', `/users/${hr.id}`, 200, { roleId: 'ADMIN' });
    expect(await call(hr.token, 'patch', `/users/${other.id}`, 403, { isActive: true })).toMatchObject({ code: 'OWN_RECORD' });
    const { people } = await call(owner.token, 'get', '/hr-roles', 200);
    expect(people.find((person: Json) => person.userId === hr.id).employee).toEqual({ id: own.id, name: 'Meena' });
  });

  it('keeps the HR role when an ordinary invitation is sent, and the invitation to HR too', async () => {
    if (!E2E_DB_ENABLED) return;
    jest.spyOn(app.get(MailService), 'sendTenantMailOrPlatform').mockResolvedValue(undefined as never);
    const ordinary = (email: string, status: number) => call(owner.token, 'post', '/users/invite', status, { email, roleId: 'SALES', shopId: owner.shopId });
    const hr = await hrAlone();
    expect(await ordinary(hr.email, 409)).toMatchObject({ code: 'ALREADY_MEMBER' });
    const email = newEmail();
    await invite(201, { email });
    await ordinary(email, 201);
    const { invitations } = await call(owner.token, 'get', '/hr-roles', 200);
    expect(invitations.map((row: Json) => row.email)).toEqual([email]);
  });
});
