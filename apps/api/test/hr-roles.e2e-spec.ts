import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName, SubscriptionStatus } from '@prisma/client';
import { generateSync } from 'otplib';
import request = require('supertest');
import { MailService } from '../src/common/mail/mail.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import type { RequestUser } from '../src/common/types/request-user';
import { AuthService } from '../src/modules/auth/auth.service';
import { PhoneNumberService } from '../src/modules/auth/phone-number.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Person = { id: string; email: string; token: string };
const PHONE = { 'X-Client': 'mobile-app', 'X-Device-Id': 'device-hr-roles-1' };

/** The Owner gives and takes HR and the sight of salaries, over HTTP on a real database. */
describe('HR role: who has it and who sees salaries (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let admin: Person;
  const codes = new Map<string, string>();
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ MFA_REQUIRED_ROLES: '', OTP_PROVIDER: 'dummy', OTP_DUMMY_CODE: '000000' })) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const mail = app.get(MailService);
    jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
    jest.spyOn(mail, 'sendPlatformMail').mockResolvedValue(undefined as never);
    jest.spyOn(mail, 'sendPasswordResetOtp').mockImplementation(async ({ to, otpCode }) => void codes.set(to, otpCode) as never);
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await switchHr(true);
    await openHr(prisma, owner.user.id);
    admin = await person(RoleName.ADMIN);
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  const switchHr = (on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-office', on);

  async function call(token: string, method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const signIn = async (userId: string) => (await app.get(AuthService, { strict: false }).issueSessionForUser(userId)).accessToken;
  const membershipOf = (id: string) => prisma.companyMembership.findUniqueOrThrow({ where: { userId_companyId: { userId: id, companyId: owner.companyId } } });

  /** A login the Owner makes with a password of their own choice, as on the Users page. */
  async function person(role: RoleName): Promise<Person> {
    const email = `roles-${randomUUID().slice(0, 8)}@e2e.local`;
    const { id } = await call(owner.token, 'post', '/users', 201, { name: `Colleague ${role}`, email, password: 'Chosen-by-others-1', roleId: role, shopId: owner.shopId });
    return { id, email, token: await signIn(id) };
  }
  /** "Forgot password", with the code from the mailbox of `email`. */
  async function askForCode(email: string) {
    // The limits of reset mails are not what is tested here.
    await prisma.passwordResetRequest.updateMany({ data: { requestedIp: null, createdAt: new Date(Date.now() - 2 * 3_600_000) } });
    await request(app.getHttpServer()).post('/api/v1/auth/password-reset/request').send({ email, method: 'otp' }).expect(201);
  }
  const choosePassword = (email: string) =>
    request(app.getHttpServer()).post('/api/v1/auth/mobile/password-reset/complete').set(PHONE).send({ email, otp: codes.get(email), newPassword: 'My-own-secret-2' });
  async function chooseOwnPassword({ email }: Person): Promise<Json> {
    await askForCode(email);
    return unwrap<Json>((await choosePassword(email).expect(201)).body);
  }
  const turnOnTwoStep = (id: string) => prisma.user.update({ where: { id }, data: { mfaEnabled: true, mfaEnrolledAt: new Date(), mfaOwnSince: new Date() } });
  const codeOf = (secret: string) => generateSync({ secret });
  /** Turns the authenticator app on over HTTP; returns its secret. */
  async function enrol(token: string): Promise<string> {
    const { manualCode, challengeToken } = await call(token, 'post', '/auth/mfa/settings/enroll/start', 201, {});
    await call(token, 'post', '/auth/mfa/settings/enroll/verify', 201, { token: challengeToken, code: codeOf(manualCode) });
    return manualCode;
  }
  /** Somebody whose login is proven to be theirs, signed in with HR open. */
  async function trusted(role: RoleName): Promise<Person> {
    const made = await person(role);
    await chooseOwnPassword(made);
    await turnOnTwoStep(made.id);
    const signedIn = { ...made, token: await signIn(made.id) };
    await openHr(prisma, made.id);
    return signedIn;
  }
  async function hrPerson(role: RoleName = RoleName.SALES) {
    const hr = await trusted(role);
    await call(owner.token, 'post', `/hr-roles/${hr.id}/give`, 200);
    return hr;
  }
  const employee = (more: Json) => call(owner.token, 'post', '/employees', 201, { name: 'Record', employeeCode: `R-${randomUUID().slice(0, 6)}`, ...more });
  const listed = async (id: string) => (await call(owner.token, 'get', '/hr-roles', 200)).people.find((entry: Json) => entry.userId === id);

  it('HR goes only to a login the person made their own, and then set up two-step for', async () => {
    if (!E2E_DB_ENABLED) return;
    const priya = await person(RoleName.SALES);
    const give = (status: number) => call(owner.token, 'post', `/hr-roles/${priya.id}/give`, status);
    // Two-step from before the person chose their own password.
    await turnOnTwoStep(priya.id);
    expect(await give(409)).toMatchObject({ code: 'HR_NEEDS_OWN_PASSWORD' });
    await chooseOwnPassword(priya);
    expect(await give(409)).toMatchObject({ code: 'HR_NEEDS_NEW_TWO_STEP' });
    expect(await listed(priya.id)).toMatchObject({ isHr: false, seesSalaries: false, salaryRule: 'ROLE', canBeHr: true, problem: { code: 'HR_NEEDS_NEW_TWO_STEP', message: expect.any(String) }, employee: null });
    await turnOnTwoStep(priya.id);
    // A new number moves the date of the set-up, and a later reset is no new start: the two-step stays theirs.
    await prisma.user.update({ where: { id: priya.id }, data: { mfaEnrolledAt: new Date() } });
    await chooseOwnPassword(priya);
    await give(200);
    await give(200);

    expect(await listed(priya.id)).toMatchObject({ isHr: true, seesSalaries: true, problem: null });
    const token = await signIn(priya.id);
    await openHr(prisma, priya.id);
    await call(token, 'get', '/payroll/runs', 200);
    await call(owner.token, 'post', `/hr-roles/${priya.id}/take`, 200);
    expect((await call(token, 'get', '/payroll/runs', 403)).code).not.toMatch(/^HR_/);

    const { data } = await call(owner.token, 'get', '/hr-history?kind=rights', 200).then((lines) => ({ data: Array.isArray(lines) ? lines : lines.data }));
    expect(data.map((line: Json) => [line.action, line.changes[0].to])).toEqual([['HR_TAKEN', 'Colleague SALES'], ['HR_GIVEN', 'Colleague SALES']]);
  });

  it('a proof from another mailbox does not count, nor does a code sent there before', async () => {
    if (!E2E_DB_ENABLED) return;
    const priya = await person(RoleName.SALES);
    const mailbox = `admin-${randomUUID().slice(0, 8)}@e2e.local`;
    await call(admin.token, 'patch', `/users/${priya.id}`, 200, { email: mailbox });
    await askForCode(mailbox);
    await call(admin.token, 'patch', `/users/${priya.id}`, 200, { email: priya.email });
    expect((await choosePassword(mailbox).expect(400)).body.error).toMatchObject({ code: 'RESET_CODE_REFUSED' });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: priya.id } })).toMatchObject({ loginProvenAt: null });

    // Proven there, and moved to the real address by the "change my email" page.
    await turnOnTwoStep(priya.id);
    await prisma.user.update({ where: { id: priya.id }, data: { loginProvenAt: new Date(), loginProvenFor: mailbox } });
    expect(await call(owner.token, 'post', `/hr-roles/${priya.id}/give`, 409)).toMatchObject({ code: 'HR_NEEDS_OWN_PASSWORD' });
  });

  it('two-step counts only when it was turned on with the own password, and can be set up anew for that', async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = 'OWNER,ADMIN,ACCOUNTANT';
    try {
      const secret = await enrol(admin.token);
      const keepsItOn = async (token: string) => (await call(token, 'get', '/auth/account-security', 200)).mfaRequired;
      const allow = (status: number) => call(owner.token, 'post', `/hr-roles/${admin.id}/salaries/allow`, status);
      expect(await keepsItOn(admin.token)).toBe(true);
      await call(admin.token, 'post', '/auth/mfa/settings/disable', 403, { code: codeOf(secret) });
      const { challengeToken } = await chooseOwnPassword(admin);
      expect(await allow(409)).toMatchObject({ code: 'HR_NEEDS_NEW_TWO_STEP' });

      // In by number or Google, with the second step from before: not the way to make it one's own.
      const other = await signIn(admin.id);
      expect(await keepsItOn(other)).toBe(true);
      await call(other, 'post', '/auth/mfa/settings/disable', 403, { code: codeOf(secret) });

      const own = unwrap<Json>((await request(app.getHttpServer()).post('/api/v1/auth/mobile/mfa/login/verify').send({ challengeToken, code: codeOf(secret) }).expect(201)).body).accessToken;
      expect(await keepsItOn(own)).toBe(false);
      await call(own, 'post', '/auth/mfa/settings/disable', 201, { code: codeOf(secret) });
      // The other sign-in turns it on first: still not the person's own.
      await enrol(other);
      expect(await allow(409)).toMatchObject({ code: 'HR_NEEDS_NEW_TWO_STEP' });
      await prisma.user.update({ where: { id: admin.id }, data: { mfaEnabled: false, mfaMethod: null, mfaSecretEncrypted: null } });
      await enrol(own);
      expect(await keepsItOn(own)).toBe(true);
      await allow(200);
    } finally {
      process.env.MFA_REQUIRED_ROLES = '';
    }
  });

  it('a password change sent before the person chose their own does not come through after it', async () => {
    if (!E2E_DB_ENABLED) return;
    const priya = await person(RoleName.SALES);
    const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: priya.id } });
    const auth = app.get(AuthService, { strict: false });
    await chooseOwnPassword(priya);
    const before = await prisma.user.findUniqueOrThrow({ where: { id: priya.id } });
    // What the request had read when it checked the old password, a moment before the reset.
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce({ id: priya.id, isActive: true, passwordHash } as never);
    await expect(auth.updatePassword(priya.id, { currentPassword: 'Chosen-by-others-1', newPassword: 'Too-late-now-4' } as never)).rejects.toThrow('Current password is incorrect');
    expect(await prisma.user.findUniqueOrThrow({ where: { id: priya.id } })).toMatchObject({ passwordHash: before.passwordHash, loginProvenAt: before.loginProvenAt });
  });

  it('a new number for two-step from another kind of sign-in ends whose it is, and one of their own proves nothing new', async () => {
    if (!E2E_DB_ENABLED) return;
    const priya = await trusted(RoleName.SALES);
    const own = (await prisma.session.findFirstOrThrow({ where: { userId: priya.id, revokedAt: null, passwordSetAt: { not: null } } })).id;
    const other = (await prisma.session.findFirstOrThrow({ where: { userId: priya.id, revokedAt: null, passwordSetAt: null } })).id;
    const numbers = app.get(PhoneNumberService, { strict: false });
    const number = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
    const move = async (sessionId: string) => {
      const actor = { id: priya.id, companyId: owner.companyId, sessionId } as RequestUser;
      const { ticket } = await numbers.startChange(actor, number(), {});
      await numbers.verifyChange(actor, ticket, '000000', {});
      return (await prisma.user.findUniqueOrThrow({ where: { id: priya.id } })).mfaOwnSince;
    };
    await prisma.user.update({ where: { id: priya.id }, data: { mfaMethod: 'SMS', phoneE164: `+91${number()}`, phoneVerifiedAt: new Date() } });
    expect(await move(own)).not.toBeNull();
    expect(await move(other)).toBeNull();
    expect(await move(own)).toBeNull();
  });

  it('whoever gets salaries by their role or its list passes the same door', async () => {
    if (!E2E_DB_ENABLED) return;
    const accountant = await person(RoleName.ACCOUNTANT);
    expect(await call(accountant.token, 'get', '/payroll/runs', 403)).toMatchObject({ code: 'HR_NEEDS_OWN_PASSWORD' });
    const [seller, unproven] = [await trusted(RoleName.SALES), await person(RoleName.SALES)];
    const { permissions } = (await call(owner.token, 'get', '/users/roles/list', 200)).find((role: Json) => role.name === 'SALES');
    const save = (token: string, status: number, list: string[]) => call(token, 'patch', '/users/roles/SALES/permissions', status, { permissions: list });
    await save(owner.token, 200, [...permissions, 'payroll:read']);
    await call(seller.token, 'get', '/payroll/runs', 200);
    expect(await call(unproven.token, 'get', '/payroll/runs', 403)).toMatchObject({ code: 'HR_NEEDS_OWN_PASSWORD' });
    // The Owner alone decides who sees salaries, in both directions.
    await save(admin.token, 403, permissions);

    // The Owner's no for one of them can be taken back, whatever the role is called.
    await call(owner.token, 'post', `/hr-roles/${seller.id}/salaries/refuse`, 200);
    expect(await listed(seller.id)).toMatchObject({ seesSalaries: false, salaryRule: 'NO', canSeeSalaries: true });
    await call(owner.token, 'post', `/hr-roles/${seller.id}/salaries/allow`, 200);
    expect(await listed(seller.id)).toMatchObject({ seesSalaries: true, salaryRule: 'ROLE' });
  });

  it('only the Owner decides, with a fresh code to give and none to take', async () => {
    if (!E2E_DB_ENABLED) return;
    const hr = await hrPerson();
    const other = await trusted(RoleName.SALES);
    for (const token of [admin.token, hr.token]) {
      for (const path of ['give', 'take', 'salaries/allow', 'salaries/refuse']) expect(await call(token, 'post', `/hr-roles/${other.id}/${path}`, 403)).toMatchObject({ code: 'OWNER_ONLY' });
      expect(await call(token, 'get', '/hr-roles', 403)).toMatchObject({ code: 'OWNER_ONLY' });
    }
    await prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt: null } });
    expect(await call(owner.token, 'post', `/hr-roles/${other.id}/give`, 403)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    expect(await call(owner.token, 'post', `/hr-roles/${other.id}/salaries/allow`, 403)).toMatchObject({ code: 'HR_CODE_REQUIRED' });
    // Taking away works at once: with the switch off, and after the plan has ended.
    await switchHr(false);
    await prisma.company.update({ where: { id: owner.companyId }, data: { subscriptionStatus: SubscriptionStatus.EXPIRED, subscriptionEndsAt: new Date(Date.now() - 90 * 864e5) } });
    await call(owner.token, 'post', `/hr-roles/${hr.id}/take`, 200);
    expect(await membershipOf(hr.id)).toMatchObject({ isHr: false });
  });

  it('gives nothing in a company without an HR role, nor to a role that has no place in HR', async () => {
    if (!E2E_DB_ENABLED) return;
    const seller = await trusted(RoleName.SALES);
    expect(await call(owner.token, 'post', `/hr-roles/${owner.user.id}/give`, 400)).toMatchObject({ code: 'HR_NOT_FOR_ROLE' });
    expect(await call(owner.token, 'post', `/hr-roles/${seller.id}/salaries/allow`, 400)).toMatchObject({ code: 'HR_NOT_FOR_ROLE' });
    await call(owner.token, 'post', `/hr-roles/${randomUUID()}/give`, 404);
    await switchHr(false);
    expect(await call(owner.token, 'post', `/hr-roles/${seller.id}/give`, 403)).toMatchObject({ code: 'HR_NOT_AVAILABLE' });
    expect(await call(owner.token, 'get', '/hr-roles', 200)).toMatchObject({ available: false, roles: expect.arrayContaining([expect.objectContaining({ name: 'ADMIN', rights: ['employee:write'] })]) });
  });

  it('the Owner says yes or no to salaries for one login', async () => {
    if (!E2E_DB_ENABLED) return;
    const accountant = await trusted(RoleName.ACCOUNTANT);
    await call(accountant.token, 'get', '/payroll/runs', 200);
    await call(owner.token, 'post', `/hr-roles/${accountant.id}/salaries/refuse`, 200);
    await call(accountant.token, 'get', '/payroll/runs', 403);
    expect(await listed(accountant.id)).toMatchObject({ seesSalaries: false, salaryRule: 'NO' });
    await call(owner.token, 'post', `/hr-roles/${accountant.id}/salaries/allow`, 200);
    expect(await listed(accountant.id)).toMatchObject({ seesSalaries: true, salaryRule: 'ROLE' });

    const second = await trusted(RoleName.ADMIN);
    await call(owner.token, 'post', `/hr-roles/${second.id}/salaries/allow`, 200);
    await call(second.token, 'get', '/payroll/runs', 200);
    await call(second.token, 'post', '/payroll/runs', 403, { periodYear: 2026, periodMonth: 11 });
    // The yes was for the role they had.
    await call(owner.token, 'patch', `/users/${second.id}`, 200, { roleId: 'SALES' });
    expect(await membershipOf(second.id)).toMatchObject({ seesPay: null });

    const hr = await hrPerson();
    expect(await call(owner.token, 'post', `/hr-roles/${hr.id}/salaries/refuse`, 409)).toMatchObject({ code: 'HR_SEES_SALARIES' });
    // A supplier has no place in HR.
    await call(owner.token, 'patch', `/users/${hr.id}`, 200, { roleId: 'VENDOR' });
    expect(await membershipOf(hr.id)).toMatchObject({ isHr: false });
  });

  it('an Admin changes nothing about a login that sees salaries, but may pause it', async () => {
    if (!E2E_DB_ENABLED) return;
    const accountant = await trusted(RoleName.ACCOUNTANT);
    const hr = await hrPerson();
    for (const { id } of [accountant, hr]) {
      for (const change of [{ password: 'Taken-over-1234' }, { email: 'mine@e2e.local' }, { roleId: 'VIEWER' }]) {
        expect(await call(admin.token, 'patch', `/users/${id}`, 403, change)).toMatchObject({ code: 'OWNER_ONLY' });
      }
      await call(admin.token, 'patch', `/users/${id}`, 200, { name: 'New name' });
      await call(admin.token, 'patch', `/users/${id}`, 200, { isActive: false });
      expect(await call(admin.token, 'patch', `/users/${id}`, 403, { isActive: true })).toMatchObject({ code: 'OWNER_ONLY' });
      await call(owner.token, 'patch', `/users/${id}`, 200, { isActive: true });
    }
    // Without an HR role in the company, an Admin moves an Accountant to another role as before.
    await switchHr(false);
    await call(admin.token, 'patch', `/users/${accountant.id}`, 200, { roleId: 'VIEWER' });
    expect(await call(admin.token, 'patch', `/users/${hr.id}`, 403, { roleId: 'VIEWER' })).toMatchObject({ code: 'OWNER_ONLY' });
  });

  it('a password from somebody else ends the proof, and with it HR', async () => {
    if (!E2E_DB_ENABLED) return;
    const seller = await trusted(RoleName.SALES);
    await call(admin.token, 'patch', `/users/${seller.id}`, 200, { password: 'Known-to-admin-1' });
    expect(await call(owner.token, 'post', `/hr-roles/${seller.id}/give`, 409)).toMatchObject({ code: 'HR_NEEDS_OWN_PASSWORD' });
    const hr = await hrPerson();
    await call(owner.token, 'patch', `/users/${hr.id}`, 200, { password: 'From-the-owner-1' });
    expect(await call(await signIn(hr.id), 'get', '/payroll/runs', 403)).toMatchObject({ code: 'HR_NEEDS_OWN_PASSWORD' });
  });

  it('whoever sees salaries keeps two-step on', async () => {
    if (!E2E_DB_ENABLED) return;
    const hr = await hrPerson();
    expect(await call(hr.token, 'get', '/auth/account-security', 200)).toMatchObject({ mfaRequired: true });
    expect((await call(hr.token, 'post', '/auth/mfa/settings/disable', 403, { code: '123456' })).message).toContain('has to stay on');
    const seller = await trusted(RoleName.SALES);
    expect(await call(seller.token, 'get', '/auth/account-security', 200)).toMatchObject({ mfaRequired: false });
  });

  it('HR does not decide with which number or login somebody who sees salaries gets in', async () => {
    if (!E2E_DB_ENABLED) return;
    const hr = await hrPerson();
    const accountant = await trusted(RoleName.ACCOUNTANT);
    const theirs = await employee({ userId: accountant.id, phone: '9876500001' });
    const own = await employee({ userId: hr.id, phone: '9876500002' });
    const plain = await employee({ phone: '9876500003' });
    for (const { id } of [theirs, own]) expect(await call(hr.token, 'patch', `/employees/${id}`, 403, { phone: '9876500009' })).toMatchObject({ code: 'OWNER_ONLY' });
    await call(hr.token, 'patch', `/employees/${theirs.id}`, 200, { designation: 'Senior' });
    expect(await call(hr.token, 'patch', `/employees/${theirs.id}`, 403, { userId: null })).toMatchObject({ code: 'OWNER_ONLY' });
    await call(hr.token, 'patch', `/employees/${plain.id}`, 200, { phone: '9876500004' });
    const second = await trusted(RoleName.ACCOUNTANT);
    expect(await call(hr.token, 'post', '/employees', 403, { name: 'X', employeeCode: 'X-1', userId: second.id })).toMatchObject({ code: 'OWNER_ONLY' });
    await call(owner.token, 'patch', `/employees/${theirs.id}`, 200, { phone: '9876500009' });
    expect(await call(hr.token, 'get', '/auth/hr-access', 200)).toMatchObject({ can: { changePeople: true, showCode: true, approvePhone: true, giveHr: false } });
  });
});
