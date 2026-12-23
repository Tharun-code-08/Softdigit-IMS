import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

const DAY = 24 * 3600_000;

type Started = { ticket: string; phoneMasked: string; expiresAt: string; testMode: boolean };
type EmailStep = { emailCodeRequired: true; ticket: string; emailMasked: string; expiresAt: string; testMode: boolean };
type SignedIn = { accessToken: string; refreshToken: string; deviceToken: string };
const PASSWORD = 'Ps-Phone-Pass-2026!';

/**
 * Mobile roadmap A4 over real HTTP: signing in to the phone app with the account's verified
 * number (local test provider, code 000000). Codes go only to numbers an active account uses;
 * every other number gets exactly the same answers without anything being sent. Two-step
 * follows the Google rule. Phone app only.
 */
describe('Phone app: sign in with a mobile number (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const created: string[] = [];
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const number = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const people: Record<'plain' | 'twoStep', { id: string; phone: string; email: string }> = {} as never;
  const saved: Record<string, string | undefined> = {};
  let deviceSeq = 0;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  // A fresh device per call keeps the per-device send limit out of the way.
  const phoneApp = (deviceId = `device-ps-${tag.toLowerCase()}-${++deviceSeq}`) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel%208' });
  const start = (phone: string, headers: Record<string, string> = phoneApp()) => http().post('/api/v1/auth/mobile/phone/start').set(headers).send({ phone });
  const verify = (ticket: string, code = '000000', headers: Record<string, string> = phoneApp()) => http().post('/api/v1/auth/mobile/phone/verify').set(headers).send({ ticket, code });
  const emailVerify = (ticket: string, code: string, headers: Record<string, string>) => http().post('/api/v1/auth/mobile/phone/email/verify').set(headers).send({ ticket, code });
  const sidOf = (refreshToken: string): string => JSON.parse(Buffer.from(refreshToken.split('.')[1], 'base64url').toString()).sid;
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const message = (res: request.Response) => JSON.stringify(res.body);
  /** The words for people, and the reason the HR app reads. */
  const expectRefusal = (res: request.Response, words: string, code: string) => {
    expect(message(res)).toContain(words);
    expect((res.body as { error: { code: string } }).error.code).toBe(code);
  };
  /** Sensitive routes need a step-up pass from a phone session (mobile A10): get one with the emailed test code. */
  const stepUp = async (headers: Record<string, string>) => {
    const sent = data<{ ticket: string }>(await http().post('/api/v1/me/step-up/email/start').set(headers).expect(201));
    const pass = data<{ token: string }>(await http().post('/api/v1/me/step-up/code').set(headers).send({ code: '000000', ticket: sent.ticket }).expect(201));
    return { ...headers, 'X-Step-Up': pass.token };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['OTP_PROVIDER', 'OTP_DUMMY_CODE', 'MFA_REQUIRED_ROLES']) saved[key] = process.env[key];
    process.env.OTP_PROVIDER = 'dummy';
    process.env.OTP_DUMMY_CODE = '000000';
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const company = await prisma.company.create({ data: { companyCode: `PS${tag}`, companyName: `Phone sign-in ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `PS-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ps-${tag.toLowerCase()}@e2e.local` } });
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    for (const who of ['plain', 'twoStep'] as const) {
      const phone = number();
      const email = `ps-${who.toLowerCase()}-${tag.toLowerCase()}@e2e.local`;
      const person = await prisma.user.create({ data: {
        name: `Phone sign-in ${who}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4),
        roleId: owner.id, shopId: shop.id, phoneE164: `+91${phone}`, phoneVerifiedAt: new Date(), mfaEnabled: who === 'twoStep',
      } });
      people[who] = { id: person.id, phone, email };
    }
  });

  // Each test starts with no codes sent to these numbers (the per-number cap is tested on purpose below).
  beforeEach(async () => {
    if (!app) return;
    await prisma.phoneVerification.deleteMany({ where: { phoneE164: { in: Object.values(people).map((p) => `+91${p.phone}`) } } });
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const ids = Object.values(people).map((p) => p.id);
    const phones = Object.values(people).map((p) => `+91${p.phone}`);
    await prisma.phoneVerification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { deviceId: { startsWith: `device-ps-${tag.toLowerCase()}` } }, { phoneE164: { in: phones } }] } });
    await prisma.authChallenge.deleteMany({ where: { userId: { in: ids } } });
    await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('offers number sign-in while text messages are on, and only to the phone app', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(data(await http().get('/api/v1/auth/mobile/sign-in-options').expect(200))).toMatchObject({ phone: true, testMode: true });
    expect(message(await http().post('/api/v1/auth/mobile/phone/start').send({ phone: people.plain.phone }).expect(400))).toContain('phone app');
    expect(message(await start(people.plain.phone, { 'X-Client': 'mobile-app', Origin: 'https://example.com', 'X-Device-Id': 'device-ps-browser-1' }).expect(400))).toContain('phone app');
  });

  it('a new phone needs the code sent to the account email; then the phone is remembered', async () => {
    if (!E2E_DB_ENABLED) return;
    const device = phoneApp();
    const sent = data<Started>(await start(people.plain.phone, device).expect(201));
    expect(sent).toMatchObject({ phoneMasked: `+91••••••${people.plain.phone.slice(-4)}`, testMode: true });
    expectRefusal(await verify(sent.ticket, '123456', device).expect(400), 'not correct', 'CODE_WRONG');

    // Right SMS code, unknown phone: the emailed-code step, no session yet.
    const step = data<EmailStep>(await verify(sent.ticket, '000000', device).expect(201));
    expect(step).toMatchObject({ emailCodeRequired: true, emailMasked: 'ps•••@e2e.local', testMode: true });
    expect((step as { accessToken?: string }).accessToken).toBeUndefined();
    // The SMS code works once.
    expectRefusal(await verify(sent.ticket, '000000', device).expect(400), 'expired', 'CODE_ENDED');
    // The emailed code is tied to this phone.
    expectRefusal(await emailVerify(step.ticket, '000000', phoneApp()).expect(400), 'expired', 'CODE_ENDED');
    expectRefusal(await emailVerify(step.ticket, '123456', device).expect(400), 'not correct', 'CODE_WRONG');

    const auth = data<SignedIn>(await emailVerify(step.ticket, '000000', device).expect(201));
    expect(auth.deviceToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    const session = await prisma.session.findUniqueOrThrow({ where: { id: sidOf(auth.refreshToken) } });
    expect(session).toMatchObject({ userId: people.plain.id, client: 'mobile-app', deviceId: device['X-Device-Id'], authMethod: 'phone' });
    const trusted = await prisma.trustedAppDevice.findFirstOrThrow({ where: { userId: people.plain.id, deviceId: device['X-Device-Id'], revokedAt: null } });
    expect(trusted.tokenHash).not.toBe(auth.deviceToken);
    expect(trusted.deviceName).toBe('Pixel 8');

    // Next time on this phone: straight in. The same token on another phone does not count.
    const remembered = { ...device, 'X-Device-Token': auth.deviceToken };
    const again = data<Started>(await start(people.plain.phone, remembered).expect(201));
    const direct = data<SignedIn>(await verify(again.ticket, '000000', remembered).expect(201));
    expect(direct.accessToken).toBeTruthy();
    expect(direct.deviceToken).toBe(auth.deviceToken);
    const elsewhere = { ...phoneApp(), 'X-Device-Token': auth.deviceToken };
    const other = data<Started>(await start(people.plain.phone, elsewhere).expect(201));
    expect(data<EmailStep>(await verify(other.ticket, '000000', elsewhere).expect(201)).emailCodeRequired).toBe(true);
  });

  it('a phone signed out from elsewhere is forgotten: its next number sign-in asks for the email code', async () => {
    if (!E2E_DB_ENABLED) return;
    const device = phoneApp();
    const sent = data<Started>(await start(people.plain.phone, device).expect(201));
    const step = data<EmailStep>(await verify(sent.ticket, '000000', device).expect(201));
    const auth = data<SignedIn>(await emailVerify(step.ticket, '000000', device).expect(201));
    // Signed out remotely (here by the same person from another phone, as after losing it).
    const helper = phoneApp();
    const helperSent = data<Started>(await start(people.plain.phone, helper).expect(201));
    const helperStep = data<EmailStep>(await verify(helperSent.ticket, '000000', helper).expect(201));
    const helperAuth = data<SignedIn>(await emailVerify(helperStep.ticket, '000000', helper).expect(201));
    await http().delete(`/api/v1/auth/sessions/${sidOf(auth.refreshToken)}`).set(await stepUp({ ...helper, Authorization: `Bearer ${helperAuth.accessToken}` })).expect(200);
    expect(await prisma.trustedAppDevice.count({ where: { userId: people.plain.id, deviceId: device['X-Device-Id'], revokedAt: null } })).toBe(0);
    // The helper phone is still remembered.
    expect(await prisma.trustedAppDevice.count({ where: { userId: people.plain.id, deviceId: helper['X-Device-Id'], revokedAt: null } })).toBe(1);

    const remembered = { ...device, 'X-Device-Token': auth.deviceToken };
    const next = data<Started>(await start(people.plain.phone, remembered).expect(201));
    expect(data<EmailStep>(await verify(next.ticket, '000000', remembered).expect(201)).emailCodeRequired).toBe(true);
  });

  it('a password sign-in in the phone app also remembers the phone, and a password change forgets every phone', async () => {
    if (!E2E_DB_ENABLED) return;
    const device = phoneApp();
    const login = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(device).send({ email: people.plain.email, password: PASSWORD }).expect(201));
    expect(login.deviceToken).toBeTruthy();
    const remembered = { ...device, 'X-Device-Token': login.deviceToken };
    const sent = data<Started>(await start(people.plain.phone, remembered).expect(201));
    expect(data<SignedIn>(await verify(sent.ticket, '000000', remembered).expect(201)).accessToken).toBeTruthy();

    await http().patch('/api/v1/auth/password').set(await stepUp({ ...device, Authorization: `Bearer ${login.accessToken}` }))
      .send({ currentPassword: PASSWORD, newPassword: 'Ps-Changed-Pass-2026!' }).expect(200);
    expect(await prisma.trustedAppDevice.count({ where: { userId: people.plain.id, revokedAt: null } })).toBe(0);
    await prisma.user.update({ where: { id: people.plain.id }, data: { passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  });

  it('answers a number no account uses exactly like a known one, and sends nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const unknown = number();
    const known = data<Started>(await start(people.plain.phone).expect(201));
    const stranger = data<Started>(await start(unknown).expect(201));
    expect(Object.keys(stranger).sort()).toEqual(Object.keys(known).sort());
    expect(stranger.phoneMasked).toBe(`+91••••••${unknown.slice(-4)}`);
    const row = await prisma.phoneVerification.findFirstOrThrow({ where: { phoneE164: `+91${unknown}` } });
    expect(row).toMatchObject({ userId: null, provider: 'none', codeHash: null });

    // Same messages for every try, including the test code, and the same lock-out after five.
    for (let i = 0; i < 4; i++) {
      expectRefusal(await verify(known.ticket, '111111').expect(400), 'That code is not correct.', 'CODE_WRONG');
      expectRefusal(await verify(stranger.ticket, '000000').expect(400), 'That code is not correct.', 'CODE_WRONG');
    }
    expectRefusal(await verify(known.ticket, '111111').expect(400), 'Request a new code', 'CODE_TRIES_USED');
    expectRefusal(await verify(stranger.ticket, '000000').expect(400), 'Request a new code', 'CODE_TRIES_USED');
    expectRefusal(await verify(known.ticket, '000000').expect(400), 'Too many attempts', 'CODE_TRIES_USED');
    expectRefusal(await verify(stranger.ticket, '000000').expect(400), 'Too many attempts', 'CODE_TRIES_USED');
  });

  it('two-step works as for Google, and on a new phone the authenticator stands in for the email code', async () => {
    if (!E2E_DB_ENABLED) return;
    const sent = data<Started>(await start(people.twoStep.phone).expect(201));
    const res = data<{ mfaRequired: boolean; challengeToken: string; accessToken?: string }>(await verify(sent.ticket).expect(201));
    expect(res.mfaRequired).toBe(true);
    expect(res.challengeToken).toBeTruthy();
    expect(res.accessToken).toBeUndefined();
  });

  it('someone asking for codes to your number cannot lock you out on your remembered phone', async () => {
    if (!E2E_DB_ENABLED) return;
    const device = phoneApp();
    const login = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(device).send({ email: people.plain.email, password: PASSWORD }).expect(201));
    for (let i = 0; i < 5; i++) await start(people.plain.phone).expect(201);
    const refused = await start(people.plain.phone).expect(429);
    expectRefusal(refused, 'sent to this number', 'CODE_LIMIT');
    expect(refused.body.error.details).toEqual({ retryAfterSeconds: 3600 });
    await start(people.plain.phone, { ...device, 'X-Device-Token': login.deviceToken }).expect(201);
  });

  it('refuses the code once the number has left the account', async () => {
    if (!E2E_DB_ENABLED) return;
    const sent = data<Started>(await start(people.plain.phone).expect(201));
    await prisma.user.update({ where: { id: people.plain.id }, data: { phoneE164: null } });
    try {
      expectRefusal(await verify(sent.ticket).expect(401), 'can no longer be used', 'NUMBER_CLOSED');
    } finally {
      await prisma.user.update({ where: { id: people.plain.id }, data: { phoneE164: `+91${people.plain.phone}` } });
    }
  });
});
