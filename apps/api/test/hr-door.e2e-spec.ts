import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { MfaMethod, RoleName, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { generateSync } from 'otplib';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import type { RequestUser } from '../src/common/types/request-user';
import { PhoneNumberService } from '../src/modules/auth/phone-number.service';
import { AuthService, type LoginContext } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { login, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Headers = Record<string, string>;

const MOBILE_CODE = '000000';
const HR_ADDRESSES = ['/employees', '/employees/summary', '/payroll/runs', '/payroll/components', '/hr-history', '/staff-logins', '/hr-setup/available'];
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

/** The door of the HR pages over HTTP, on a real database: two-step, the 30-minute lock and the fresh code. */
describe('HR pages: two-step, lock and fresh code (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    const env = { OTP_PROVIDER: 'dummy', OTP_DUMMY_CODE: MOBILE_CODE, MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hr1:${Buffer.alloc(32, 1).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hr1' };
    for (const [key, value] of Object.entries(env)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await switchHr(true);
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  const switchHr = (on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-office', on);

  async function call(token: string, method: 'get' | 'post' | 'patch', path: string, status: number, body?: Json, headers: Headers = {}) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set({ Authorization: `Bearer ${token}`, ...headers });
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const codeOf = (secret: string, secondsAhead = 0) => generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + secondsAhead });
  const access = (token: string, headers?: Headers) => call(token, 'get', '/auth/hr-access', 200, undefined, headers);
  const confirm = (token: string, status: number, body: Json) => call(token, 'post', '/auth/hr-access/confirm', status, body);

  /** A sign-in without a typed second step: a remembered browser, Google without two-step, or a phone app. */
  const signInQuietly = async (userId: string, ctx: LoginContext = {}) => (await app.get(AuthService, { strict: false }).issueSessionForUser(userId, ctx)).accessToken;
  const sessionsOf = (userId: string) => ({ userId, revokedAt: null });

  async function useMobileCodes(userId: string) {
    const phoneE164 = `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
    await prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true, mfaMethod: MfaMethod.SMS, mfaEnrolledAt: minutesAgo(60 * 24), phoneE164, phoneVerifiedAt: new Date() } });
  }
  async function typeMobileCode(token: string, code: string, status: number) {
    // Past the wait of a minute between two codes; they still count for the hour.
    await prisma.phoneVerification.updateMany({ data: { sentAt: minutesAgo(2) }, where: { userId: owner.user.id } });
    await call(token, 'post', '/auth/hr-access/code', 200, {});
    return confirm(token, status, { code });
  }

  /** Somebody else in the company, with the marks of the HR role. */
  async function colleague(role: RoleName, marks: { isHr?: boolean; seesPay?: boolean }) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({
      data: { name: `Colleague ${role}`, email: `door-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: await bcrypt.hash('x', 4), roleId, shopId: owner.shopId },
    });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    return { id, token: await signInQuietly(id) };
  }

  it('closes nothing while the company has no HR role', async () => {
    if (!E2E_DB_ENABLED) return;
    await switchHr(false);
    for (const path of HR_ADDRESSES) await call(owner.token, 'get', path, 200);
    expect(await access(owner.token)).toMatchObject({ applies: false, state: 'OPEN', can: { changePeople: true } });
  });

  it('needs two-step, a sign-in after it was set up, and a code', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const path of HR_ADDRESSES) expect(await call(owner.token, 'get', path, 403)).toMatchObject({ code: 'HR_TWO_STEP_REQUIRED' });
    await call(owner.token, 'get', '/products', 200);
    expect(await access(owner.token)).toMatchObject({ applies: true, state: 'TWO_STEP_REQUIRED', twoStep: { enabled: false } });

    // Set up inside this sign-in: it does not prove who opened it, and a code from it changes nothing.
    const setup = await call(owner.token, 'post', '/auth/mfa/settings/enroll/start', 201, {});
    const code = codeOf(setup.manualCode);
    await call(owner.token, 'post', '/auth/mfa/settings/enroll/verify', 201, { token: setup.challengeToken, code });
    expect(await call(owner.token, 'get', '/employees', 403)).toMatchObject({ code: 'HR_SIGN_IN_AGAIN' });
    expect(await confirm(owner.token, 403, { code })).toMatchObject({ code: 'HR_SIGN_IN_AGAIN' });

    const quiet = await signInQuietly(owner.user.id);
    expect(await call(quiet, 'get', '/employees', 403)).toMatchObject({ code: 'HR_LOCKED' });

    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: owner.user.email, password: WORKFLOW_OWNER_PASSWORD }).expect(201);
    const { challengeToken } = unwrap<Json>(res.body);
    const signedIn = unwrap<Json>((await request(app.getHttpServer()).post('/api/v1/auth/mobile/mfa/login/verify').send({ challengeToken, code }).expect(201)).body);
    for (const path of HR_ADDRESSES) await call(signedIn.accessToken, 'get', path, 200);
    expect(await access(signedIn.accessToken)).toMatchObject({ state: 'OPEN', codeUntil: null });
    // Each sign-in has its own lock.
    expect(await call(quiet, 'get', '/employees', 403)).toMatchObject({ code: 'HR_LOCKED' });

    // The code that signed in opens nothing more. The next one does, once.
    expect(await confirm(quiet, 400, { code })).toMatchObject({ code: 'CODE_ENDED' });
    const next = codeOf(setup.manualCode, 30);
    expect(await confirm(quiet, 200, { code: next })).toMatchObject({ state: 'OPEN', codeUntil: expect.any(String) });
    expect(await confirm(quiet, 400, { code: next })).toMatchObject({ code: 'CODE_ENDED' });
  });

  it('a code found right in the two-step settings opens nothing here', async () => {
    if (!E2E_DB_ENABLED) return;
    const setup = await call(owner.token, 'post', '/auth/mfa/settings/enroll/start', 201, {});
    await call(owner.token, 'post', '/auth/mfa/settings/enroll/verify', 201, { token: setup.challengeToken, code: codeOf(setup.manualCode) });
    const token = await signInQuietly(owner.user.id);
    const next = codeOf(setup.manualCode, 30);
    await call(token, 'post', '/auth/mfa/settings/backup-codes/regenerate', 201, { code: next });
    expect(await confirm(token, 400, { code: next })).toMatchObject({ code: 'CODE_ENDED' });
    expect(await access(token)).toMatchObject({ state: 'LOCKED' });
  });

  it('a new number for two-step, also from the phone app, needs a new sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    await useMobileCodes(owner.user.id);
    const token = await signInQuietly(owner.user.id);
    await openHr(prisma, owner.user.id);
    await call(token, 'get', '/employees', 200);
    const numbers = app.get(PhoneNumberService, { strict: false });
    const actor = { id: owner.user.id, companyId: owner.companyId } as RequestUser;
    const { ticket } = await numbers.startChange(actor, `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`, {});
    await numbers.verifyChange(actor, ticket, MOBILE_CODE, {});
    expect(await call(token, 'get', '/employees', 403)).toMatchObject({ code: 'HR_SIGN_IN_AGAIN' });
    expect(await call(token, 'post', '/auth/hr-access/code', 403, {})).toMatchObject({ code: 'HR_SIGN_IN_AGAIN' });
  });

  it('asks for a fresh code before a bank account is changed, a number is shown, and a run is approved or paid', async () => {
    if (!E2E_DB_ENABLED) return;
    await useMobileCodes(owner.user.id);
    const token = await signInQuietly(owner.user.id);
    await prisma.session.updateMany({ where: sessionsOf(owner.user.id), data: { hrUsedAt: new Date() } });
    const nobody = randomUUID();
    const needsCode = { code: 'HR_CODE_REQUIRED' };

    const person = await call(token, 'post', '/employees', 201, { name: 'Asha Rao', employeeCode: 'D-1' });
    expect(await call(token, 'post', '/employees', 403, { name: 'New', employeeCode: 'D-2', bankIfsc: 'HDFC0000001' })).toMatchObject(needsCode);
    expect(await call(token, 'patch', `/employees/${person.id}`, 403, { designation: 'Lead', upiId: 'asha@upi' })).toMatchObject(needsCode);
    expect(await call(token, 'post', `/employees/${person.id}/reveal`, 403, { field: 'bankAccountNumber' })).toMatchObject(needsCode);
    expect(await call(token, 'post', `/payroll/runs/${nobody}/approve`, 403, { expectedNetTotal: '1.00' })).toMatchObject(needsCode);
    expect(await call(token, 'post', `/payroll/runs/${nobody}/pay`, 403, {})).toMatchObject(needsCode);
    expect(await call(token, 'get', `/employees/${person.id}`, 200)).toMatchObject({ designation: null, upiId: null });
    await call(token, 'patch', `/employees/${person.id}`, 200, { designation: 'Cashier' });

    await typeMobileCode(token, MOBILE_CODE, 200);
    await call(token, 'patch', `/employees/${person.id}`, 200, { upiId: 'asha@upi', bankAccountNumber: '123456789012' });
    expect(await call(token, 'post', `/employees/${person.id}/reveal`, 201, { field: 'bankAccountNumber' })).toMatchObject({ value: '123456789012' });

    await prisma.session.updateMany({ where: sessionsOf(owner.user.id), data: { hrCodeAt: minutesAgo(6) } });
    expect(await call(token, 'post', `/employees/${person.id}/reveal`, 403, { field: 'bankAccountNumber' })).toMatchObject(needsCode);
  });

  it('locks after 30 minutes without use, and work in the background is no use', async () => {
    if (!E2E_DB_ENABLED) return;
    await useMobileCodes(owner.user.id);
    const token = await signInQuietly(owner.user.id);
    const lastUsed = (minutes: number) => prisma.session.updateMany({ where: sessionsOf(owner.user.id), data: { hrUsedAt: minutesAgo(minutes) } });
    const minutesLeft = async (headers?: Headers) => Math.round((new Date((await access(token, headers)).openUntil).getTime() - Date.now()) / 60_000);

    await lastUsed(20);
    expect(await minutesLeft()).toBe(10);
    await call(token, 'get', '/employees', 200, undefined, { 'X-Idle-Ms': String(25 * 60_000) });
    expect(await minutesLeft()).toBe(10);
    await call(token, 'get', '/employees', 200, undefined, { 'X-Idle-Ms': String(5 * 60_000) });
    expect(await minutesLeft()).toBe(25);
    expect(await minutesLeft({ 'X-Idle-Ms': '0' })).toBe(30);

    await lastUsed(31);
    expect(await call(token, 'get', '/employees', 403)).toMatchObject({ code: 'HR_LOCKED' });
    expect(await access(token, { 'X-Idle-Ms': '0' })).toMatchObject({ state: 'LOCKED', twoStep: { method: 'sms' } });
    await typeMobileCode(token, MOBILE_CODE, 200);
    await call(token, 'get', '/employees', 200);
    await call(token, 'post', '/auth/hr-access/lock', 200);
    expect(await call(token, 'get', '/employees', 403)).toMatchObject({ code: 'HR_LOCKED' });
  });

  it('five wrong codes lock the login and close HR; right ones never add up', async () => {
    if (!E2E_DB_ENABLED) return;
    await useMobileCodes(owner.user.id);
    const token = await signInQuietly(owner.user.id);
    for (let i = 0; i < 5; i++) await typeMobileCode(token, MOBILE_CODE, 200);
    for (const left of ['4 tries', '3 tries', '2 tries', '1 try']) {
      const refused = await typeMobileCode(token, '111111', 400);
      expect(refused).toMatchObject({ code: 'CODE_WRONG', message: expect.stringContaining(`${left} left`) });
    }
    await call(token, 'get', '/employees', 200);
    expect(await typeMobileCode(token, '111111', 400)).toMatchObject({ code: 'LOGIN_LOCKED', details: { retryAfterSeconds: expect.any(Number) } });
    expect(await call(token, 'get', '/employees', 403)).toMatchObject({ code: 'HR_LOCKED' });
    expect(await confirm(token, 400, { code: MOBILE_CODE })).toMatchObject({ code: 'LOGIN_LOCKED' });
    expect(await call(token, 'post', '/auth/hr-access/code', 400, {})).toMatchObject({ code: 'LOGIN_LOCKED' });
    // After the lock the count starts again, and a right code forgets the lock.
    await prisma.user.update({ where: { id: owner.user.id }, data: { lockedUntil: null } });
    expect(await typeMobileCode(token, '111111', 400)).toMatchObject({ code: 'CODE_WRONG', message: expect.stringContaining('4 tries left') });
    await typeMobileCode(token, MOBILE_CODE, 200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).failedLoginCount).toBe(0);
    // Twelve codes for HR in this hour left the ones for signing in alone.
    const signIn = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: owner.user.email, password: WORKFLOW_OWNER_PASSWORD }).expect(201);
    expect(unwrap<Json>(signIn.body)).toMatchObject({ mfaRequired: true, codeSent: true });
  });

  it('the right code sent twice, after wrong ones, opens HR and locks nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    await useMobileCodes(owner.user.id);
    const token = await signInQuietly(owner.user.id);
    for (let i = 0; i < 3; i++) await typeMobileCode(token, '111111', 400);
    await prisma.phoneVerification.updateMany({ data: { sentAt: minutesAgo(2) }, where: { userId: owner.user.id } });
    await call(token, 'post', '/auth/hr-access/code', 200, {});
    const answers = await Promise.all([1, 2].map(() => request(app.getHttpServer()).post('/api/v1/auth/hr-access/confirm').set('Authorization', `Bearer ${token}`).send({ code: MOBILE_CODE })));
    expect(answers.map((res) => res.body.error?.code ?? res.status).sort()).toEqual([200, 'CODE_ENDED']);
    await call(token, 'get', '/employees', 200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).lockedUntil).toBeNull();
  });

  it('guesses sent at the same moment get no more tries', async () => {
    if (!E2E_DB_ENABLED) return;
    await useMobileCodes(owner.user.id);
    const token = await signInQuietly(owner.user.id);
    await call(token, 'post', '/auth/hr-access/code', 200, {});
    const answers = await Promise.all(Array.from({ length: 9 }, () => request(app.getHttpServer()).post('/api/v1/auth/hr-access/confirm').set('Authorization', `Bearer ${token}`).send({ code: '111111' })));
    expect(answers.filter((res) => res.body.error?.code !== 'LOGIN_LOCKED').length).toBeLessThanOrEqual(4);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).lockedUntil).not.toBeNull();
  });

  it('opens on the website only, and with a token that names its sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    await useMobileCodes(owner.user.id);
    const phone = await signInQuietly(owner.user.id, { client: 'mobile-app', deviceId: 'device-door-1' });
    await openHr(prisma, owner.user.id);
    expect(await call(phone, 'get', '/employees', 403)).toMatchObject({ code: 'HR_WEBSITE_ONLY' });
    expect(await confirm(phone, 403, { code: MOBILE_CODE })).toMatchObject({ code: 'HR_WEBSITE_ONLY' });

    const token = await signInQuietly(owner.user.id);
    await openHr(prisma, owner.user.id);
    await call(token, 'get', '/employees', 200);
    const jwt = app.get(JwtService, { strict: false });
    const { sid, iat: _iat, exp: _exp, ...older } = jwt.decode(token) as Json;
    expect(sid).toEqual(expect.any(String));
    const fromBefore = await jwt.signAsync(older, { secret: process.env.JWT_SECRET });
    await call(fromBefore, 'get', '/products', 200);
    await call(fromBefore, 'get', '/employees', 401);
    await prisma.session.update({ where: { id: sid }, data: { revokedAt: new Date() } });
    await call(token, 'get', '/employees', 401);
  });

  it('opens also after the plan has ended', async () => {
    if (!E2E_DB_ENABLED) return;
    await useMobileCodes(owner.user.id);
    const token = await signInQuietly(owner.user.id);
    await prisma.company.update({ where: { id: owner.companyId }, data: { subscriptionStatus: SubscriptionStatus.EXPIRED, subscriptionEndsAt: minutesAgo(60 * 24 * 90) } });
    await typeMobileCode(token, MOBILE_CODE, 200);
    await call(token, 'get', '/payroll/runs', 200);
  });

  it('the marks give their rights from now on, and only through the door, with the switch on or off', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const on of [true, false]) {
      await switchHr(on);
      const hr = await colleague(RoleName.SALES, { isHr: true });
      expect(await call(hr.token, 'get', '/employees', 403)).toMatchObject({ code: 'HR_NEEDS_OWN_PASSWORD' });
      await openHr(prisma, hr.id);
      await call(hr.token, 'get', '/payroll/runs', 200);
      await call(hr.token, 'post', '/employees', 201, { name: 'By HR', employeeCode: `M-${on}` });
      expect(await call(hr.token, 'get', '/auth/me', 200)).toMatchObject({ isHr: true, role: 'SALES', permissions: expect.arrayContaining(['payroll:manage', 'employee:private']) });

      const admin = await colleague(RoleName.ADMIN, { seesPay: true });
      expect(await call(admin.token, 'get', '/payroll/runs', 403)).toMatchObject({ code: 'HR_NEEDS_OWN_PASSWORD' });
      await openHr(prisma, admin.id);
      await call(admin.token, 'get', '/payroll/runs', 200);
      expect((await call(admin.token, 'post', '/payroll/runs', 403, { periodYear: 2026, periodMonth: 11 })).code).not.toMatch(/^HR_/);
      expect(await access(admin.token)).toMatchObject({ applies: true, state: 'OPEN', can: { changePeople: false } });
    }
    await switchHr(true);
    const refused = await colleague(RoleName.ACCOUNTANT, { seesPay: false });
    expect((await call(refused.token, 'get', '/payroll/runs', 403)).code).not.toMatch(/^HR_/);
    // An Admin who sees no salaries keeps the staff list without two-step.
    const plain = await colleague(RoleName.ADMIN, {});
    await call(plain.token, 'get', '/employees', 200);
    expect(await call(plain.token, 'get', '/auth/me', 200)).not.toHaveProperty('isHr');
  });

  it('signs in as before', async () => {
    if (!E2E_DB_ENABLED) return;
    const { accessToken } = await login(app, owner.user.email, WORKFLOW_OWNER_PASSWORD);
    await call(accessToken, 'get', '/auth/me', 200);
  });
});
