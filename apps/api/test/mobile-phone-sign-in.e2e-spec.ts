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
  const people: Record<'plain' | 'twoStep', { id: string; phone: string }> = {} as never;
  const saved: Record<string, string | undefined> = {};
  let deviceSeq = 0;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  // A fresh device per call keeps the per-device send limit out of the way.
  const phoneApp = (deviceId = `device-ps-${tag.toLowerCase()}-${++deviceSeq}`) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel%208' });
  const start = (phone: string, headers: Record<string, string> = phoneApp()) => http().post('/api/v1/auth/mobile/phone/start').set(headers).send({ phone });
  const verify = (ticket: string, code = '000000', headers: Record<string, string> = phoneApp()) => http().post('/api/v1/auth/mobile/phone/verify').set(headers).send({ ticket, code });
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const message = (res: request.Response) => JSON.stringify(res.body);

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
      const person = await prisma.user.create({ data: {
        name: `Phone sign-in ${who}`, email: `ps-${who.toLowerCase()}-${tag.toLowerCase()}@e2e.local`, passwordHash: await bcrypt.hash(randomUUID(), 4),
        roleId: owner.id, shopId: shop.id, phoneE164: `+91${phone}`, phoneVerifiedAt: new Date(), mfaEnabled: who === 'twoStep',
      } });
      people[who] = { id: person.id, phone };
    }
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
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('offers number sign-in while text messages are on, and only to the phone app', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(data(await http().get('/api/v1/auth/mobile/sign-in-options').expect(200))).toEqual({ phone: true, testMode: true });
    expect(message(await http().post('/api/v1/auth/mobile/phone/start').send({ phone: people.plain.phone }).expect(400))).toContain('phone app');
    expect(message(await start(people.plain.phone, { 'X-Client': 'mobile-app', Origin: 'https://example.com', 'X-Device-Id': 'device-ps-browser-1' }).expect(400))).toContain('phone app');
  });

  it('signs in with the code: a phone-app session recorded as a number sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    const device = phoneApp();
    const sent = data<Started>(await start(people.plain.phone, device).expect(201));
    expect(sent).toMatchObject({ phoneMasked: `+91••••••${people.plain.phone.slice(-4)}`, testMode: true });
    expect(message(await verify(sent.ticket, '123456', device).expect(400))).toContain('not correct');
    const auth = data<{ accessToken: string; refreshToken: string }>(await verify(sent.ticket, '000000', device).expect(201));
    expect(auth.accessToken).toBeTruthy();
    const sid = JSON.parse(Buffer.from(auth.refreshToken.split('.')[1], 'base64url').toString()).sid;
    const session = await prisma.session.findUniqueOrThrow({ where: { id: sid } });
    expect(session).toMatchObject({ userId: people.plain.id, client: 'mobile-app', deviceId: device['X-Device-Id'], authMethod: 'phone' });
    // The code works once.
    expect(message(await verify(sent.ticket, '000000', device).expect(400))).toContain('expired');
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
      expect(message(await verify(known.ticket, '111111').expect(400))).toContain('That code is not correct.');
      expect(message(await verify(stranger.ticket, '000000').expect(400))).toContain('That code is not correct.');
    }
    expect(message(await verify(known.ticket, '111111').expect(400))).toContain('Request a new code');
    expect(message(await verify(stranger.ticket, '000000').expect(400))).toContain('Request a new code');
    expect(message(await verify(known.ticket, '000000').expect(400))).toContain('Too many attempts');
    expect(message(await verify(stranger.ticket, '000000').expect(400))).toContain('Too many attempts');
  });

  it('two-step works as for Google: an account with an authenticator gets its challenge, not a session', async () => {
    if (!E2E_DB_ENABLED) return;
    const sent = data<Started>(await start(people.twoStep.phone).expect(201));
    const res = data<{ mfaRequired: boolean; challengeToken: string; accessToken?: string }>(await verify(sent.ticket).expect(201));
    expect(res.mfaRequired).toBe(true);
    expect(res.challengeToken).toBeTruthy();
    expect(res.accessToken).toBeUndefined();
  });

  it('refuses the code once the number has left the account', async () => {
    if (!E2E_DB_ENABLED) return;
    const sent = data<Started>(await start(people.plain.phone).expect(201));
    await prisma.user.update({ where: { id: people.plain.id }, data: { phoneE164: null } });
    try {
      expect(message(await verify(sent.ticket).expect(401))).toContain('can no longer be used');
    } finally {
      await prisma.user.update({ where: { id: people.plain.id }, data: { phoneE164: `+91${people.plain.phone}` } });
    }
  });
});
