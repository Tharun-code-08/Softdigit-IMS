import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingCycle, MfaMethod, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { signStepUpPass } from '../src/common/auth/step-up';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

const DAY = 24 * 3600_000;

/**
 * Mobile roadmap A3 over real HTTP: a person adds their own mobile number with an SMS code
 * (local test provider, code 000000). Codes are single-use and tied to a ticket; a number
 * belongs to one account; foreign and invalid numbers are refused before any code is sent.
 */
describe('Adding a mobile number (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const created: string[] = [];
  const users: Record<'a' | 'b', { id: string; email: string; token: string }> = {} as never;
  const password = 'Pl-Phone-Pass-2026!';
  const tag = randomUUID().slice(0, 6).toUpperCase();
  // A fresh, valid Indian mobile number per run (starts with 9, ten digits).
  const number = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const asUser = (who: 'a' | 'b', deviceId = `device-${who}-${tag.toLowerCase()}-01`) => ({
    Authorization: `Bearer ${users[who].token}`, 'X-Client': 'mobile-app', 'X-Device-Id': deviceId,
  });
  // Adding a number is confirmed on the phone: the pass is for the device the person signed in on.
  const confirmed = (who: 'a' | 'b') => ({ 'X-Step-Up': signStepUpPass(app.get(ConfigService), users[who].id, `device-${who}-${tag.toLowerCase()}-01`).token });
  const start = (who: 'a' | 'b', phone: string, deviceId?: string) => http().post('/api/v1/me/phone/start').set({ ...asUser(who, deviceId), ...confirmed(who) }).send({ phone });
  const verify = (who: 'a' | 'b', ticket: string, code = '000000') => http().post('/api/v1/me/phone/verify').set(asUser(who)).send({ ticket, code });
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
    const company = await prisma.company.create({ data: { companyCode: `PL${tag}`, companyName: `Phone link ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `PL-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pl-${tag.toLowerCase()}@e2e.local` } });
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    for (const who of ['a', 'b'] as const) {
      const email = `pl-${who}-${tag.toLowerCase()}@e2e.local`;
      const person = await prisma.user.create({ data: { name: `Phone link ${who}`, email, passwordHash: await bcrypt.hash(password, 4), roleId: owner.id, shopId: shop.id } });
      const auth = data<{ accessToken: string }>(await http().post('/api/v1/auth/mobile/login').set({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-${who}-${tag.toLowerCase()}-01` }).send({ email, password }).expect(201));
      users[who] = { id: person.id, email, token: auth.accessToken };
    }
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const ids = Object.values(users).map((u) => u.id);
    await prisma.phoneVerification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('shows no number yet, and refuses invalid and non-Indian numbers before sending anything', async () => {
    if (!E2E_DB_ENABLED) return;
    const status = data<{ phone: string | null; canAdd: boolean; testMode: boolean }>(await http().get('/api/v1/me/phone').set(asUser('a')).expect(200));
    expect(status).toEqual({ phone: null, phoneVerifiedAt: null, canAdd: true, testMode: true });
    expect(message(await start('a', '12345').expect(400))).toContain('valid mobile number');
    expect(message(await start('a', '+14155550123').expect(400))).toContain('Indian');
    expect(await prisma.phoneVerification.count({ where: { userId: users.a.id } })).toBe(0);
  });

  it('sends no code until the person has confirmed it is them', async () => {
    if (!E2E_DB_ENABLED) return;
    const refused = await http().post('/api/v1/me/phone/start').set(asUser('a')).send({ phone: number() }).expect(403);
    expect(message(refused)).toContain('STEP_UP_REQUIRED');
    expect(await prisma.phoneVerification.count({ where: { userId: users.a.id } })).toBe(0);
  });

  it('adds the number with the code; the ticket works once and stores only a hash', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = number();
    const sent = data<{ ticket: string; phoneMasked: string }>(await start('a', phone).expect(201));
    expect(sent.phoneMasked).toBe(`+91••••••${phone.slice(-4)}`);
    const row = await prisma.phoneVerification.findFirstOrThrow({ where: { userId: users.a.id, purpose: 'LINK' }, orderBy: { sentAt: 'desc' } });
    expect(row.ticketHash).not.toBe(sent.ticket);
    expect(row.deviceId).toBe(`device-a-${tag.toLowerCase()}-01`);

    expect(message(await verify('a', sent.ticket, '123456').expect(400))).toContain('not correct');
    const added = data<{ phone: string }>(await verify('a', sent.ticket).expect(201));
    expect(added.phone).toBe(`+91••••••${phone.slice(-4)}`);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: users.a.id } });
    expect(user.phoneE164).toBe(`+91${phone}`);
    expect(user.phoneVerifiedAt).toBeInstanceOf(Date);
    // Replaying the same ticket and code does nothing.
    expect(message(await verify('a', sent.ticket).expect(400))).toContain('expired');

    const status = data<{ phone: string; canAdd: boolean }>(await http().get('/api/v1/me/phone').set(asUser('a')).expect(200));
    expect(status).toMatchObject({ phone: `+91••••••${phone.slice(-4)}`, canAdd: false });
    expect(message(await start('a', number()).expect(409))).toContain('already has a mobile number');
    expect(message(await start('a', phone).expect(409))).toContain('already your number');
  });

  it('a number on another account waits for approval, and nobody can use someone else’s ticket', async () => {
    if (!E2E_DB_ENABLED) return;
    const taken = (await prisma.user.findUniqueOrThrow({ where: { id: users.a.id } })).phoneE164!;
    expect(message(await start('b', taken).expect(409))).toContain('NUMBER_NEEDS_APPROVAL');

    // B starts a code for a free number; A cannot redeem B's ticket, and A's try costs B nothing.
    const phone = number();
    const sent = data<{ ticket: string }>(await start('b', phone).expect(201));
    expect(message(await verify('a', sent.ticket).expect(400))).toContain('expired');
    const row = await prisma.phoneVerification.findFirstOrThrow({ where: { userId: users.b.id, purpose: 'LINK' }, orderBy: { sentAt: 'desc' } });
    expect(row).toMatchObject({ attempts: 0, consumedAt: null });
    await verify('b', sent.ticket).expect(201);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users.b.id } })).phoneE164).toBe(`+91${phone}`);
  });

  it('never takes the number away from two-step that has no other way to send codes', async () => {
    if (!E2E_DB_ENABLED) return;
    const ids = [users.a.id, users.b.id];
    await prisma.phoneVerification.deleteMany({ where: { userId: { in: ids } } });
    const stepUp = (who: 'a' | 'b') => ({ ...asUser(who), 'X-Step-Up': signStepUpPass(app.get(ConfigService), users[who].id, `device-${who}-${tag.toLowerCase()}-01`).token });
    const set = (who: 'a' | 'b', fields: object) => prisma.user.update({ where: { id: users[who].id }, data: fields });
    const row = (who: 'a' | 'b') => prisma.user.findUniqueOrThrow({ where: { id: users[who].id } });
    const remove = () => http().delete('/api/v1/me/phone').set(stepUp('a'));
    const held = `+91${number()}`;
    await set('a', { phoneE164: held, phoneVerifiedAt: new Date(), mfaEnabled: true, mfaMethod: MfaMethod.SMS, mfaSecretEncrypted: null });
    await set('b', { phoneE164: `+91${number()}`, phoneVerifiedAt: new Date() });

    // Mobile codes only: confirming an action goes by email, not an app that does not exist.
    expect(data<{ authenticator: boolean }>(await http().get('/api/v1/me/step-up').set(asUser('a')).expect(200)).authenticator).toBe(false);
    expect(message(await http().post('/api/v1/me/step-up/code').set(asUser('a')).send({ code: '123456' }).expect(400))).toContain('by email');

    expect(message(await remove().expect(409))).toContain('sign-in codes go to this number');

    // Another account can no longer take it over, with or without an authenticator app on the holder: it asks.
    await prisma.phoneVerification.deleteMany({ where: { userId: { in: ids } } });
    const changeB = () => http().post('/api/v1/me/phone/change/start').set(stepUp('b')).send({ phone: held });
    expect(message(await changeB().expect(409))).toContain('NUMBER_NEEDS_APPROVAL');
    expect(await row('a')).toMatchObject({ phoneE164: held, mfaMethod: MfaMethod.SMS });
    expect((await row('b')).phoneE164).not.toBe(held);

    // With an authenticator app too, the app takes over when the number is removed, and then the number is free.
    await set('a', { mfaSecretEncrypted: 'set' });
    await remove().expect(200);
    expect(await row('a')).toMatchObject({ phoneE164: null, mfaEnabled: true, mfaMethod: MfaMethod.TOTP });
    const sent = data<{ ticket: string }>(await changeB().expect(201));
    await http().post('/api/v1/me/phone/change/verify').set(asUser('b')).send({ ticket: sent.ticket, code: '000000' }).expect(201);
    expect(await row('b')).toMatchObject({ phoneE164: held, phoneShared: false });

    await set('a', { phoneE164: `+91${number()}`, phoneVerifiedAt: new Date(), mfaMethod: MfaMethod.SMS });
    await remove().expect(200);
    expect(await row('a')).toMatchObject({ phoneE164: null, mfaEnabled: true, mfaMethod: MfaMethod.TOTP });

    await set('a', { mfaEnabled: false, mfaMethod: null, mfaSecretEncrypted: null });
  });

  it('limits codes per phone: the fourth request from one device within ten minutes is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    await prisma.user.update({ where: { id: users.b.id }, data: { phoneE164: null, phoneVerifiedAt: null } });
    const device = `device-b-${tag.toLowerCase()}-03`;
    for (let i = 0; i < 3; i++) await start('b', number(), device).expect(201);
    expect(message(await start('b', number(), device).expect(429))).toContain('from this phone');
  });
});
