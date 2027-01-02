import { createHmac, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { MfaService } from '../src/modules/auth/mfa.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type SignedIn = { accessToken: string; refreshToken: string; user: { id: string } };
type Pass = { token: string; expiresAt: string };
const PASSWORD = 'Su-Step-Pass-2026!';

/**
 * Mobile roadmap A10 over real HTTP: step-up before sensitive actions in the phone app. A phone
 * session needs a 5-minute pass on marked routes; it gets one by signing a 60-second challenge with
 * its key (registered right after sign-in, or with a code), or with an authenticator or emailed
 * code. Website and old-app sessions are not affected. Keys are real Ed25519 keys.
 */
describe('Phone app: step-up before sensitive actions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const created: string[] = [];
  const emails: string[] = [];
  const saved: Record<string, string | undefined> = {};
  let shopId: string;
  let seq = 0;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const code = (res: request.Response) => (res.body?.error?.code ?? res.body?.code) as string | undefined;
  const device = () => `device-su-${tag}-${++seq}`;
  const phoneHeaders = (deviceId: string) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel%208' });
  const keyPair = () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    return { publicKey: publicKey.export({ format: 'jwk' }).x as string, privateKey };
  };

  async function person(who: string, extra: { mfaEnabled?: boolean } = {}) {
    const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const email = `su-${who}-${tag}@e2e.local`;
    emails.push(email);
    return prisma.user.create({ data: { name: `Step-up ${who}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId, ...extra } });
  }
  async function phoneSignIn(email: string, deviceId = device()) {
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(phoneHeaders(deviceId)).send({ email, password: PASSWORD }).expect(201));
    const auth = (extra: Record<string, string> = {}) => ({ ...phoneHeaders(deviceId), Authorization: `Bearer ${signedIn.accessToken}`, ...extra });
    return { ...signedIn, deviceId, auth };
  }
  type Phone = Awaited<ReturnType<typeof phoneSignIn>>;
  const register = (p: Phone, publicKey: string, extra: Record<string, string> = {}) => http().post('/api/v1/me/step-up/key').set(p.auth(extra)).send({ publicKey });
  async function confirm(p: Phone, privateKey: KeyObject): Promise<Pass> {
    const { nonce } = data<{ nonce: string }>(await http().post('/api/v1/me/step-up/challenge').set(p.auth()).expect(201));
    const signature = sign(null, Buffer.from(`softdigit-step-up\n${nonce}\n${p.user.id}\n${p.deviceId}`), privateKey).toString('base64url');
    return data<Pass>(await http().post('/api/v1/me/step-up/verify').set(p.auth()).send({ nonce, signature }).expect(201));
  }
  /** A sensitive route that needs nothing else: signing another (made-up) session out. */
  const signOutOther = (headers: Record<string, string>) => http().delete(`/api/v1/auth/sessions/${randomUUID()}`).set(headers);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ OTP_PROVIDER: 'dummy', OTP_DUMMY_CODE: '000000', MFA_REQUIRED_ROLES: '' })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const company = await prisma.company.create({ data: { companyCode: `SU${tag.toUpperCase()}`, companyName: `Step-up ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    created.push(company.id);
    shopId = (await prisma.shop.create({ data: { companyId: company.id, shopNumber: `SU-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `su-shop-${tag}@e2e.local` } })).id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const ids = (await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })).map((u) => u.id);
    await prisma.stepUpDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.authChallenge.deleteMany({ where: { userId: { in: ids } } });
    await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.phoneVerification.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('a phone session needs a pass on sensitive routes; website and old-app sessions do not', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('routes');
    const phone = await phoneSignIn(who.email);
    for (const res of [
      await signOutOther(phone.auth()),
      await http().patch('/api/v1/auth/password').set(phone.auth()).send({}),
      await http().post('/api/v1/auth/mfa/settings/disable').set(phone.auth()).send({}),
      await http().post('/api/v1/payments').set(phone.auth()).send({}),
      await http().post('/api/v1/supplier-payments').set(phone.auth()).send({}),
      await http().post(`/api/v1/payments/${randomUUID()}/reverse`).set(phone.auth()).send({}),
      await http().post('/api/v1/accounting/payment-entries').set(phone.auth()).send({}),
      await http().post(`/api/v1/invoices/${randomUUID()}/void`).set(phone.auth()).send({}),
      await http().post(`/api/v1/supplier-bills/${randomUUID()}/void`).set(phone.auth()).send({}),
      await http().post(`/api/v1/accounting/journal-entries/${randomUUID()}/cancel`).set(phone.auth()).send({}),
      await http().post('/api/v1/accounting/cash-expenses').set(phone.auth()).send({}),
      // Mobile 3.1: approving and completing a store closing (completing posts the cash short or over).
      await http().post(`/api/v1/store-closings/${randomUUID()}/approve`).set(phone.auth()).send({}),
      await http().post(`/api/v1/store-closings/${randomUUID()}/complete`).set(phone.auth()).send({}),
      // Mobile 3.3: confirming a purchase order commits spend.
      await http().post(`/api/v1/purchase-orders/${randomUUID()}/confirm`).set(phone.auth()).send({}),
      // Mobile 3.4: cancelling an e-way bill (here and on the GST portal).
      await http().post(`/api/v1/eway-bills/${randomUUID()}/cancel`).set(phone.auth()).send({}),
      await http().post(`/api/v1/eway-bills/${randomUUID()}/portal/cancel`).set(phone.auth()).send({}),
      // Credit and stock: a new credit note, posting a customer return or a damage report, approving or posting a count.
      await http().post('/api/v1/credit-notes').set(phone.auth()).send({}),
      await http().post(`/api/v1/returns/customer/${randomUUID()}/post`).set(phone.auth()).send({}),
      await http().post(`/api/v1/damaged-stock/${randomUUID()}/post`).set(phone.auth()).send({}),
      await http().post(`/api/v1/stocktakes/${randomUUID()}/approve`).set(phone.auth()).send({}),
      await http().post(`/api/v1/stocktakes/${randomUUID()}/post`).set(phone.auth()).send({}),
      // Letting somebody into the company.
      await http().post('/api/v1/users/invite').set(phone.auth()).send({}),
      await http().post('/api/v1/users').set(phone.auth()).send({}),
      // An API key, which goes on working after this sign-in has ended.
      await http().post('/api/v1/api-access/keys').set(phone.auth()).send({}),
      // Giving an account its first mobile number, here or through two-step.
      await http().post('/api/v1/me/phone/start').set(phone.auth()).send({ phone: '9876543210' }),
      await http().post('/api/v1/auth/mfa/settings/phone/start').set(phone.auth()).send({ phone: '9876543210' }),
    ]) {
      expect(res.status).toBe(403);
      expect(code(res)).toBe('STEP_UP_REQUIRED');
    }
    // Website sign-in (cookie + bearer, no device): the same routes answer as before.
    const web = data<{ accessToken: string }>(await http().post('/api/v1/auth/login').send({ email: who.email, password: PASSWORD }).expect(201));
    const webRes = await http().post('/api/v1/payments').set('Authorization', `Bearer ${web.accessToken}`).send({});
    expect(code(webRes)).not.toBe('STEP_UP_REQUIRED');
    // The installed old app (no X-Client): unchanged too.
    const old = data<{ accessToken: string }>(await http().post('/api/v1/auth/mobile/login').send({ email: who.email, password: PASSWORD }).expect(201));
    expect(code(await http().post('/api/v1/payments').set('Authorization', `Bearer ${old.accessToken}`).send({}))).not.toBe('STEP_UP_REQUIRED');
    // A routine route needs no pass.
    expect((await http().get('/api/v1/me/step-up').set(phone.auth())).status).toBe(200);
  });

  it('right after sign-in the phone registers its key; a signed challenge gives a 5-minute pass that opens the route', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('key');
    const phone = await phoneSignIn(who.email);
    const { publicKey, privateKey } = keyPair();
    expect(data<{ deviceKey: boolean }>(await http().get('/api/v1/me/step-up').set(phone.auth())).deviceKey).toBe(false);
    await register(phone, publicKey).expect(201);
    expect(data<{ deviceKey: boolean }>(await http().get('/api/v1/me/step-up').set(phone.auth())).deviceKey).toBe(true);
    const pass = await confirm(phone, privateKey);
    expect(new Date(pass.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(5 * 60_000 + 1000);
    // With the pass the route runs (the made-up session is simply not found).
    const res = await signOutOther(phone.auth({ 'X-Step-Up': pass.token }));
    expect(res.status).toBe(404);
    // The pass is not an access token.
    expect((await http().get('/api/v1/me/step-up').set({ ...phoneHeaders(phone.deviceId), Authorization: `Bearer ${pass.token}` })).status).toBe(401);
  });

  it('a pass works only on its own phone and only for 5 minutes; challenges are single-use and need the right key', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('bounds');
    const a = await phoneSignIn(who.email);
    const b = await phoneSignIn(who.email);
    const keyA = keyPair();
    await register(a, keyA.publicKey).expect(201);
    const pass = await confirm(a, keyA.privateKey);
    expect(code(await signOutOther(b.auth({ 'X-Step-Up': pass.token })))).toBe('STEP_UP_REQUIRED');
    // An expired pass (signed the way the server signs, 1 second in the past).
    const secret = createHmac('sha256', process.env.JWT_SECRET!).update('mobile-step-up-pass-v1').digest('base64url');
    const stale = new JwtService().sign({ sub: who.id, dev: a.deviceId, typ: 'step-up' }, { secret, expiresIn: -1 });
    expect(code(await signOutOther(a.auth({ 'X-Step-Up': stale })))).toBe('STEP_UP_REQUIRED');
    // Replaying a signed challenge, or signing with another key: refused.
    const { nonce } = data<{ nonce: string }>(await http().post('/api/v1/me/step-up/challenge').set(a.auth()).expect(201));
    const message = Buffer.from(`softdigit-step-up\n${nonce}\n${who.id}\n${a.deviceId}`);
    const wrong = sign(null, message, keyPair().privateKey).toString('base64url');
    expect((await http().post('/api/v1/me/step-up/verify').set(a.auth()).send({ nonce, signature: wrong })).status).toBe(400);
    const right = sign(null, message, keyA.privateKey).toString('base64url');
    // The refused attempt used the challenge up.
    expect((await http().post('/api/v1/me/step-up/verify').set(a.auth()).send({ nonce, signature: right })).status).toBe(400);
    // A challenge from phone A cannot be signed for phone B.
    const fresh = data<{ nonce: string }>(await http().post('/api/v1/me/step-up/challenge').set(a.auth()).expect(201));
    const forB = sign(null, Buffer.from(`softdigit-step-up\n${fresh.nonce}\n${who.id}\n${b.deviceId}`), keyA.privateKey).toString('base64url');
    expect((await http().post('/api/v1/me/step-up/verify').set(b.auth()).send({ nonce: fresh.nonce, signature: forB })).status).toBe(400);
    // Phone B has no key.
    expect(code(await http().post('/api/v1/me/step-up/challenge').set(b.auth()))).toBe('STEP_UP_NO_KEY');
  });

  it('later than 10 minutes after sign-in a key needs a code first: the emailed code gives a pass, and with it the key registers', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('late');
    const phone = await phoneSignIn(who.email);
    await prisma.session.updateMany({ where: { userId: who.id, deviceId: phone.deviceId }, data: { createdAt: new Date(Date.now() - 11 * 60_000) } });
    const { publicKey, privateKey } = keyPair();
    expect(code(await register(phone, publicKey))).toBe('STEP_UP_KEY_NEEDS_CODE');
    const sent = data<{ ticket: string; testMode: boolean }>(await http().post('/api/v1/me/step-up/email/start').set(phone.auth()).expect(201));
    expect(sent.testMode).toBe(true);
    expect((await http().post('/api/v1/me/step-up/code').set(phone.auth()).send({ code: '111111', ticket: sent.ticket })).status).toBe(400);
    const pass = data<Pass>(await http().post('/api/v1/me/step-up/code').set(phone.auth()).send({ code: '000000', ticket: sent.ticket }).expect(201));
    // Used once.
    expect((await http().post('/api/v1/me/step-up/code').set(phone.auth()).send({ code: '000000', ticket: sent.ticket })).status).toBe(400);
    await register(phone, publicKey, { 'X-Step-Up': pass.token }).expect(201);
    await confirm(phone, privateKey);
  });

  it('with two-step on, the authenticator code is the fallback', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('totp');
    const phone = await phoneSignIn(who.email);
    // Turn two-step on after the sign-in (the authenticator check itself is MfaService's, stubbed here).
    await prisma.user.update({ where: { id: who.id }, data: { mfaEnabled: true, mfaSecretEncrypted: 'stubbed' } });
    const check = jest.spyOn(app.get(MfaService), 'verifyAuthenticatorCode');
    check.mockResolvedValueOnce(false);
    expect((await http().post('/api/v1/me/step-up/code').set(phone.auth()).send({ code: '123456' })).status).toBe(400);
    check.mockResolvedValueOnce(true);
    const pass = data<Pass>(await http().post('/api/v1/me/step-up/code').set(phone.auth()).send({ code: '123456' }).expect(201));
    expect((await signOutOther(phone.auth({ 'X-Step-Up': pass.token }))).status).toBe(404);
    check.mockRestore();
    // With an authenticator the emailed code is not offered and not taken.
    expect(data<{ emailCode: boolean }>(await http().get('/api/v1/me/step-up').set(phone.auth())).emailCode).toBe(false);
    expect(code(await http().post('/api/v1/me/step-up/email/start').set(phone.auth()))).toBe('STEP_UP_USE_AUTHENTICATOR');
    expect(code(await http().post('/api/v1/me/step-up/code').set(phone.auth()).send({ code: '000000', ticket: 'A'.repeat(43) }))).toBe('STEP_UP_USE_AUTHENTICATOR');
  });

  it('five wrong codes in half an hour close this way for the person on every phone, and the fingerprint goes on', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('tries');
    const phone = await phoneSignIn(who.email);
    const second = await phoneSignIn(who.email);
    const { publicKey, privateKey } = keyPair();
    await register(phone, publicKey).expect(201);
    await prisma.user.update({ where: { id: who.id }, data: { mfaEnabled: true, mfaSecretEncrypted: 'stubbed' } });
    const check = jest.spyOn(app.get(MfaService), 'verifyAuthenticatorCode').mockResolvedValue(false);
    const send = (p: Phone) => http().post('/api/v1/me/step-up/code').set(p.auth()).send({ code: '123456' });
    for (let i = 0; i < 4; i += 1) expect((await send(i % 2 ? second : phone)).body.error.message).toBe('That code is not correct.');
    const last = await send(phone);
    expect([last.status, code(last), last.body.error.message]).toEqual([400, 'TOO_MANY_CODES', 'Too many wrong codes. Try again in 30 minutes, or use your fingerprint.']);

    check.mockResolvedValue(true);
    for (const p of [phone, second]) expect(code(await send(p))).toBe('TOO_MANY_CODES');
    expect(check).toHaveBeenCalledTimes(5);
    const pass = await confirm(phone, privateKey);
    expect((await signOutOther(phone.auth({ 'X-Step-Up': pass.token }))).status).toBe(404);
    // The login itself is not locked.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: who.id } })).lockedUntil).toBeNull();

    await prisma.authChallenge.updateMany({ where: { userId: who.id, tokenHash: `step-up-tries:${who.id}` }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await send(phone).expect(201);
    check.mockRestore();
  });

  it('emailed codes count with them over several emails; a right one clears them, an ended one is no try', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('mailed');
    const phone = await phoneSignIn(who.email);
    const email = async () => data<{ ticket: string }>(await http().post('/api/v1/me/step-up/email/start').set(phone.auth()).expect(201)).ticket;
    const send = (ticket: string, typed: string) => http().post('/api/v1/me/step-up/code').set(phone.auth()).send({ code: typed, ticket });
    const first = await email();
    for (let i = 0; i < 3; i += 1) expect((await send(first, '111111')).status).toBe(400);
    const next = await email();
    for (let i = 0; i < 3; i += 1) expect((await send(first, '111111')).body.error.message).toBe('This code has expired. Ask for a new one.');
    await send(next, '000000').expect(201);

    const third = await email();
    for (let i = 0; i < 3; i += 1) expect(code(await send(third, '111111'))).not.toBe('TOO_MANY_CODES');
    const fourth = await email();
    expect(code(await send(fourth, '111111'))).not.toBe('TOO_MANY_CODES');
    expect(code(await send(fourth, '111111'))).toBe('TOO_MANY_CODES');
    expect(code(await send(fourth, '000000'))).toBe('TOO_MANY_CODES');
  });

  it('signing a phone out removes its key', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('signout');
    const phone = await phoneSignIn(who.email);
    await register(phone, keyPair().publicKey).expect(201);
    expect(await prisma.stepUpDevice.count({ where: { userId: who.id, deviceId: phone.deviceId } })).toBe(1);
    await http().post('/api/v1/auth/mobile/logout').set(phone.auth()).send({ refreshToken: phone.refreshToken }).expect(201);
    expect(await prisma.stepUpDevice.count({ where: { userId: who.id, deviceId: phone.deviceId } })).toBe(0);
    // Signed out from the website as well.
    const again = await phoneSignIn(who.email);
    await register(again, keyPair().publicKey).expect(201);
    const session = await prisma.session.findFirstOrThrow({ where: { userId: who.id, deviceId: again.deviceId, revokedAt: null } });
    const web = await http().post('/api/v1/auth/login').send({ email: who.email, password: PASSWORD }).expect(201);
    const jar = ((web.get('Set-Cookie') as string[] | undefined) ?? []).map((c) => c.split(';')[0]);
    const csrf = decodeURIComponent(jar.find((c) => c.startsWith('csrf_token='))?.split('=').slice(1).join('=') ?? '');
    await http().delete(`/api/v1/auth/sessions/${session.id}`).set('Authorization', `Bearer ${data<{ accessToken: string }>(web).accessToken}`).set('Cookie', jar.join('; ')).set('X-CSRF-Token', csrf).expect(200);
    expect(await prisma.stepUpDevice.count({ where: { userId: who.id, deviceId: again.deviceId } })).toBe(0);
  });

  it('only the phone app uses the step-up routes', async () => {
    if (!E2E_DB_ENABLED) return;
    const who = await person('webonly');
    const web = data<{ accessToken: string }>(await http().post('/api/v1/auth/login').send({ email: who.email, password: PASSWORD }).expect(201));
    const res = await http().post('/api/v1/me/step-up/challenge').set('Authorization', `Bearer ${web.accessToken}`);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('phone app');
  });
});
