import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { MailService } from '../src/common/mail/mail.service';
import { GoogleIdentityService, type VerifiedGoogleIdentity } from '../src/modules/auth/google-identity.service';
import { PasswordResetService } from '../src/modules/auth/password-reset.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';
import { TenantContext } from '../src/common/tenant/tenant-context';

type SignedIn = { accessToken: string; refreshToken: string; user: { id: string } };
const PASSWORD = 'As-Account-Pass-2026!';
const RETURN = 'retailims://auth/google';

/**
 * Mobile roadmap A11 over real HTTP: account security from the phone app. Changing or removing the
 * number and signing out everywhere else need a step-up pass; a number on another account moves
 * after the SMS proof and that account is told; Google connects to the signed-in account through
 * the browser-tab hand-off; a password reset also removes the phones' step-up keys.
 */
describe('Phone app: account security (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const created: string[] = [];
  const emails: string[] = [];
  const saved: Record<string, string | undefined> = {};
  const mailed: Array<{ to: string; subject: string; text: string }> = [];
  let shopId: string;
  let companyId: string;
  let seq = 0;
  let identity: VerifiedGoogleIdentity;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const code = (res: request.Response) => (res.body?.error?.code ?? res.body?.code) as string | undefined;
  const phoneHeaders = (deviceId: string) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel%208' });
  const number = () => `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

  async function person(who: string, phoneE164?: string) {
    const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const email = `as-${who}-${tag}@e2e.local`;
    emails.push(email);
    return prisma.user.create({ data: { name: `Security ${who}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId, ...(phoneE164 ? { phoneE164, phoneVerifiedAt: new Date() } : {}) } });
  }
  async function phoneSignIn(email: string, deviceId = `device-as-${tag}-${++seq}`) {
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(phoneHeaders(deviceId)).send({ email, password: PASSWORD }).expect(201));
    const auth = (extra: Record<string, string> = {}) => ({ ...phoneHeaders(deviceId), Authorization: `Bearer ${signedIn.accessToken}`, ...extra });
    return { ...signedIn, deviceId, auth };
  }
  type Phone = Awaited<ReturnType<typeof phoneSignIn>>;
  /** A step-up pass with the emailed test code. */
  async function stepUp(p: Phone) {
    const sent = data<{ ticket: string }>(await http().post('/api/v1/me/step-up/email/start').set(p.auth()).expect(201));
    const pass = data<{ token: string }>(await http().post('/api/v1/me/step-up/code').set(p.auth()).send({ code: '000000', ticket: sent.ticket }).expect(201));
    return p.auth({ 'X-Step-Up': pass.token });
  }
  const sentTo = (email: string) => mailed.filter((m) => m.to === email);
  /** Security alerts go out after the response (fire and forget): wait briefly for one. */
  async function alertSent(email: string, subject: string) {
    for (let i = 0; i < 40 && !sentTo(email).some((m) => m.subject === subject); i++) await new Promise((r) => setTimeout(r, 50));
    return sentTo(email).some((m) => m.subject === subject);
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    const env = { OTP_PROVIDER: 'dummy', OTP_DUMMY_CODE: '000000', MFA_REQUIRED_ROLES: '', GOOGLE_CLIENT_ID: 'e2e-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'e2e-secret', GOOGLE_REDIRECT_URI: 'http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback', APP_BASE_URL: 'http://localhost:5173' };
    for (const [key, value] of Object.entries(env)) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    // Mail is captured, not sent.
    const mail = app.get(MailService);
    jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
    jest.spyOn(mail, 'sendPlatformMail').mockImplementation(async (m: { to: string; subject: string; text: string }) => { mailed.push({ to: m.to, subject: m.subject, text: m.text }); return undefined as never; });
    jest.spyOn(app.get(GoogleIdentityService), 'exchange').mockImplementation(async () => identity);
    const company = await prisma.company.create({ data: { companyCode: `AS${tag.toUpperCase()}`, companyName: `Account security ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    companyId = company.id;
    created.push(company.id);
    shopId = (await prisma.shop.create({ data: { companyId: company.id, shopNumber: `AS-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `as-shop-${tag}@e2e.local` } })).id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const ids = (await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })).map((u) => u.id);
    await prisma.signupIntent.deleteMany({ where: { userId: { in: ids } } });
    await prisma.oAuthAccount.deleteMany({ where: { userId: { in: ids } } });
    await prisma.stepUpDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.authChallenge.deleteMany({ where: { userId: { in: ids } } });
    await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.deviceRegistration.deleteMany({ where: { userId: { in: ids } } });
    await prisma.phoneVerification.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.passwordResetRequest.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('changing the number needs a pass, a code to the new number, and tells the account by email', async () => {
    if (!E2E_DB_ENABLED) return;
    const old = number();
    const who = await person('change', old);
    const phone = await phoneSignIn(who.email);
    const fresh = number();
    expect(code(await http().post('/api/v1/me/phone/change/start').set(phone.auth()).send({ phone: fresh }))).toBe('STEP_UP_REQUIRED');
    // The website cannot change it (no pass there).
    const web = data<{ accessToken: string }>(await http().post('/api/v1/auth/login').send({ email: who.email, password: PASSWORD }).expect(201));
    expect(JSON.stringify((await http().post('/api/v1/me/phone/change/start').set('Authorization', `Bearer ${web.accessToken}`).send({ phone: fresh })).body)).toMatch(/phone app|CSRF|csrf/);
    const withPass = await stepUp(phone);
    expect((await http().post('/api/v1/me/phone/change/start').set(withPass).send({ phone: old })).status).toBe(409);
    const sent = data<{ ticket: string }>(await http().post('/api/v1/me/phone/change/start').set(withPass).send({ phone: fresh }).expect(201));
    expect((await http().post('/api/v1/me/phone/change/verify').set(phone.auth()).send({ ticket: sent.ticket, code: '111111' })).status).toBeGreaterThanOrEqual(400);
    await http().post('/api/v1/me/phone/change/verify').set(phone.auth()).send({ ticket: sent.ticket, code: '000000' }).expect(201);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: who.id } })).phoneE164).toBe(fresh);
    expect(sentTo(who.email).some((m) => m.text.includes('was changed to'))).toBe(true);
  });

  it('a number another account has is never moved off it: the change waits for approval, then both have it', async () => {
    if (!E2E_DB_ENABLED) return;
    const theirs = number();
    const other = await person('other', theirs);
    const who = await person('taker', number());
    const phone = await phoneSignIn(who.email);
    const withPass = await stepUp(phone);
    expect(code(await http().post('/api/v1/me/phone/change/start').set(withPass).send({ phone: theirs }).expect(409))).toBe('NUMBER_NEEDS_APPROVAL');
    // The platform admin's yes (the Control Center route is covered in phone-share).
    await TenantContext.runWithSystemAccess(() => prisma.phoneShareRequest.updateMany({ where: { userId: who.id }, data: { status: 'APPROVED' } }));
    const sent = data<{ ticket: string }>(await http().post('/api/v1/me/phone/change/start').set(withPass).send({ phone: theirs }).expect(201));
    await http().post('/api/v1/me/phone/change/verify').set(phone.auth()).send({ ticket: sent.ticket, code: '000000' }).expect(201);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: who.id } })).toMatchObject({ phoneE164: theirs, phoneShared: true });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ phoneE164: theirs, phoneShared: false });
  });

  it('an account without a number adds one instead; removing a number needs a pass and tells the account', async () => {
    if (!E2E_DB_ENABLED) return;
    const none = await person('none');
    const a = await phoneSignIn(none.email);
    expect(JSON.stringify((await http().post('/api/v1/me/phone/change/start').set(await stepUp(a)).send({ phone: number() }).expect(409)).body)).toContain('Add one instead');
    const has = await person('remove', number());
    const b = await phoneSignIn(has.email);
    expect(code(await http().delete('/api/v1/me/phone').set(b.auth()))).toBe('STEP_UP_REQUIRED');
    await http().delete('/api/v1/me/phone').set(await stepUp(b)).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: has.id } })).phoneE164).toBeNull();
    expect(sentTo(has.email).some((m) => m.text.includes('was removed from your account'))).toBe(true);
  });

  it('adding a first number needs a pass and tells the account by email', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('first');
    const phone = await phoneSignIn(who.email);
    const fresh = number();
    expect(code(await http().post('/api/v1/me/phone/start').set(phone.auth()).send({ phone: fresh }))).toBe('STEP_UP_REQUIRED');
    const sent = data<{ ticket: string }>(await http().post('/api/v1/me/phone/start').set(await stepUp(phone)).send({ phone: fresh }).expect(201));
    await http().post('/api/v1/me/phone/verify').set(phone.auth()).send({ ticket: sent.ticket, code: '000000' }).expect(201);
    expect(sentTo(who.email).some((m) => m.subject === 'A mobile number was added - SoftdigitIMS')).toBe(true);
  });

  it('sign out everywhere else: other sessions, their remembered phones, keys and registrations go; this phone stays', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('everywhere');
    const here = await phoneSignIn(who.email);
    const there = await phoneSignIn(who.email);
    const web = data<{ accessToken: string }>(await http().post('/api/v1/auth/login').send({ email: who.email, password: PASSWORD }).expect(201));
    const key = () => (generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x as string);
    await http().post('/api/v1/me/step-up/key').set(here.auth()).send({ publicKey: key() }).expect(201);
    await http().post('/api/v1/me/step-up/key').set(there.auth()).send({ publicKey: key() }).expect(201);
    for (const d of [here.deviceId, there.deviceId]) {
      await prisma.deviceRegistration.create({ data: { userId: who.id, companyId, deviceId: d, deviceName: d, platform: 'ANDROID', isActive: true } });
    }
    expect(code(await http().post('/api/v1/auth/mobile/sessions/sign-out-everywhere').set(here.auth()).send({ refreshToken: here.refreshToken }))).toBe('STEP_UP_REQUIRED');
    const result = data<{ signedOut: number }>(await http().post('/api/v1/auth/mobile/sessions/sign-out-everywhere').set(await stepUp(here)).send({ refreshToken: here.refreshToken }).expect(201));
    expect(result.signedOut).toBe(2);
    const live = await prisma.session.findMany({ where: { userId: who.id, revokedAt: null } });
    expect(live.map((s) => s.deviceId)).toEqual([here.deviceId]);
    expect((await prisma.stepUpDevice.findMany({ where: { userId: who.id } })).map((k) => k.deviceId)).toEqual([here.deviceId]);
    expect((await prisma.deviceRegistration.findMany({ where: { userId: who.id } })).map((r) => r.deviceId)).toEqual([here.deviceId]);
    expect(await prisma.trustedAppDevice.count({ where: { userId: who.id, deviceId: there.deviceId, revokedAt: null } })).toBe(0);
    // This phone still works; the others do not.
    await http().get('/api/v1/me/step-up').set(here.auth()).expect(200);
    expect((await http().post('/api/v1/auth/mobile/refresh').set(phoneHeaders(there.deviceId)).send({ refreshToken: there.refreshToken })).status).toBe(401);
    expect(web.accessToken).toBeTruthy();
    expect(await alertSent(who.email, 'You were signed out on other devices – SoftdigitIMS')).toBe(true);
  });

  async function linkGoogle(p: Phone, who: VerifiedGoogleIdentity) {
    const started = data<{ beginUrl: string }>(await http().post('/api/v1/auth/mobile/google/link/start').set(await stepUp(p)).send({ returnUrl: RETURN }).expect(201));
    const u = new URL(started.beginUrl);
    const begin = await http().get(u.pathname + u.search).expect(302);
    identity = who;
    const state = new URL(begin.headers.location).searchParams.get('state');
    const back = await http().get(`/api/v1/auth/onboarding/google/callback?state=${state}&code=stand-in`).set('Cookie', begin.headers['set-cookie']).expect(200);
    return new URL(/href="([^"]+)"/.exec(back.text)![1].replace(/&amp;/g, '&'));
  }

  it('connects Google to the signed-in account from the phone (pass needed); a Google account on someone else is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('google');
    const phone = await phoneSignIn(who.email);
    expect(code(await http().post('/api/v1/auth/mobile/google/link/start').set(phone.auth()).send({ returnUrl: RETURN }))).toBe('STEP_UP_REQUIRED');
    const link = await linkGoogle(phone, { subject: `sub-link-${tag}`, email: `gmail-${tag}@e2e.local`, name: 'Linked', picture: null });
    expect(link.searchParams.get('linked')).toBe('1');
    expect(link.searchParams.get('code')).toBeNull();
    expect(await prisma.oAuthAccount.count({ where: { userId: who.id, provider: 'google', providerSubject: `sub-link-${tag}` } })).toBe(1);
    expect((await http().post('/api/v1/auth/mobile/google/link/start').set(await stepUp(phone)).send({ returnUrl: RETURN })).status).toBe(409);
    expect(await alertSent(who.email, 'Google sign-in added to your account – SoftdigitIMS')).toBe(true);
    // Another person tries to connect the same Google account.
    const second = await person('google2');
    const p2 = await phoneSignIn(second.email);
    const refused = await linkGoogle(p2, { subject: `sub-link-${tag}`, email: `gmail-${tag}@e2e.local`, name: 'Linked', picture: null });
    expect(refused.searchParams.get('error')).toBe('subject-taken');
  });

  it('a password reset also removes the phones’ step-up keys', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('reset');
    const phone = await phoneSignIn(who.email);
    await http().post('/api/v1/me/step-up/key').set(phone.auth()).send({ publicKey: generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x as string }).expect(201);
    const reset = app.get(PasswordResetService) as unknown as { generateOtp: () => string };
    const otp = jest.spyOn(reset, 'generateOtp').mockReturnValue('482913');
    await http().post('/api/v1/auth/password-reset/request').send({ email: who.email, method: 'otp' }).expect((res) => expect(res.status).toBeLessThan(300));
    await http().post('/api/v1/auth/password-reset/otp/complete').send({ email: who.email, otp: '482913', newPassword: `Rs-${randomBytes(4).toString('hex')}-2026!` }).expect((res) => expect(res.status).toBeLessThan(300));
    otp.mockRestore();
    expect(await prisma.stepUpDevice.count({ where: { userId: who.id } })).toBe(0);
    expect(await alertSent(who.email, 'Your password was reset – SoftdigitIMS')).toBe(true);
    expect(createHash).toBeDefined();
  });

  it('a phone app sets a new password with the emailed code, and hears one reason for every code that does not work', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('app-reset');
    const old = await phoneSignIn(who.email);
    const service = app.get(PasswordResetService) as unknown as { generateOtp: () => string };
    const otp = jest.spyOn(service, 'generateOtp').mockReturnValue('482913');
    const next = `Ap-${randomBytes(4).toString('hex')}-2026!`;
    const finish = (body: Record<string, unknown>, headers: Record<string, string> = { ...phoneHeaders(`device-as-${tag}-reset`), 'X-Client': 'hr-app' }) =>
      http().post('/api/v1/auth/mobile/password-reset/complete').set(headers).send({ email: who.email, otp: '482913', newPassword: next, ...body });

    await http().post('/api/v1/auth/password-reset/request').set(phoneHeaders(`device-as-${tag}-reset`)).send({ email: who.email, method: 'otp' }).expect((res) => expect(res.status).toBeLessThan(300));
    otp.mockRestore();

    await finish({}, {}).expect(400); // not a phone app
    const wrong = await finish({ otp: '111111' }).expect(400);
    const unknown = await finish({ email: `nobody-${tag}@e2e.local` }).expect(400);
    expect(code(wrong)).toBe('RESET_CODE_REFUSED');
    expect(wrong.body.error).toEqual({ ...unknown.body.error, ...(wrong.body.error.requestId ? { requestId: wrong.body.error.requestId } : {}) });
    const weak = await finish({ newPassword: 'short' }).expect(400);
    expect(code(weak)).not.toBe('RESET_CODE_REFUSED');

    const signedIn = data<SignedIn & { deviceToken?: string }>(await finish({}).expect(201));
    expect(signedIn).toMatchObject({ accessToken: expect.any(String), refreshToken: expect.any(String), user: { id: who.id }, deviceToken: expect.any(String) });

    // Once only; the old sign-in and the old password are over, the new one works.
    expect(code(await finish({}).expect(400))).toBe('RESET_CODE_REFUSED');
    await http().post('/api/v1/auth/mobile/refresh').set(phoneHeaders(old.deviceId)).send({ refreshToken: old.refreshToken }).expect(401);
    await http().post('/api/v1/auth/mobile/login').set(phoneHeaders(old.deviceId)).send({ email: who.email, password: PASSWORD }).expect(401);
    await http().post('/api/v1/auth/mobile/login').set(phoneHeaders(old.deviceId)).send({ email: who.email, password: next }).expect(201);
  });
});
