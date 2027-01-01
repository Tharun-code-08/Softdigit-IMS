import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { generateSync } from 'otplib';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

const DAY = 24 * 3600_000;
const PASSWORD = 'Two-Ways-Pass-2026!';
const CODE = '000000';

type Status = { enabled: boolean; method: 'sms' | 'totp' | null; mobile: boolean; app: boolean; phone: string | null };
type Challenge = { mfaRequired: true; challengeToken: string; method: 'sms' | 'totp'; availableMethods: string[]; codeSent?: boolean };
type Tokens = { accessToken: string; refreshToken: string };

/**
 * Two-step with two ways at once, over real HTTP (local test provider, code 000000): codes to the
 * mobile are the main way, and an authenticator app can be added as "another method". Sign-in
 * offers both; a client that names no way (older apps) gets the main one; either way can be removed
 * while the other stays; the last way cannot be removed.
 */
describe('Two-step: mobile code and authenticator app together (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const created: string[] = [];
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const number = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const email = `tw-${tag.toLowerCase()}@e2e.local`;
  const saved: Record<string, string | undefined> = {};
  let userId = '';
  let bearer = { Authorization: '' };
  let secret = '';
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const message = (res: request.Response) => JSON.stringify(res.body);
  const appCode = () => generateSync({ secret });
  /** The reason the apps read, next to the words for people. */
  const reason = (res: request.Response) => (res.body as { error: { code: string } }).error.code;
  /** The wait between codes and the hourly cap are tested elsewhere; each step here starts with none sent. */
  const freshCodes = () => prisma.phoneVerification.deleteMany({ where: { userId } });
  const status = async () => data<Status>(await http().get('/api/v1/auth/mfa/status').set(bearer).expect(200));
  const signIn = async () => data<Challenge>(await http().post('/api/v1/auth/mobile/login').send({ email, password: PASSWORD }).expect(201));
  const verify = (challengeToken: string, body: Record<string, unknown>) => http().post('/api/v1/auth/mobile/mfa/login/verify').send({ challengeToken, ...body });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['OTP_PROVIDER', 'OTP_DUMMY_CODE', 'MFA_REQUIRED_ROLES']) saved[key] = process.env[key];
    process.env.OTP_PROVIDER = 'dummy';
    process.env.OTP_DUMMY_CODE = CODE;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const company = await prisma.company.create({ data: { companyCode: `TW${tag}`, companyName: `Two ways ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `TW-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `tw-shop-${tag.toLowerCase()}@e2e.local` } });
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const person = await prisma.user.create({ data: { name: 'Two ways', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: owner.id, shopId: shop.id } });
    userId = person.id;
    const tokens = data<Tokens>(await http().post('/api/v1/auth/mobile/login').send({ email, password: PASSWORD }).expect(201));
    bearer = { Authorization: `Bearer ${tokens.accessToken}` };
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    await prisma.phoneVerification.deleteMany({ where: { userId } });
    await prisma.authChallenge.deleteMany({ where: { userId } });
    await prisma.userBackupCode.deleteMany({ where: { userId } });
    await prisma.trustedMfaDevice.deleteMany({ where: { userId } });
    await prisma.session.deleteMany({ where: { userId } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('turns on mobile codes first: the main way, with backup codes', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await status()).toMatchObject({ enabled: false, mobile: false, app: false, method: null });
    const started = data<{ token: string }>(await http().post('/api/v1/auth/mfa/settings/phone/start').set(bearer).send({ phone: number }).expect(201));
    const done = data<{ backupCodes: string[]; method: string }>(await http().post('/api/v1/auth/mfa/settings/phone/verify').set(bearer).send({ token: started.token, phone: number, code: CODE }).expect(201));
    expect(done.method).toBe('sms');
    expect(done.backupCodes.length).toBeGreaterThan(0);
    expect(await status()).toMatchObject({ enabled: true, method: 'sms', mobile: true, app: false });
    // With no app, sign-in offers no "another method" but the backup code.
    await freshCodes();
    const challenge = await signIn();
    expect(challenge).toMatchObject({ method: 'sms', codeSent: true });
    expect(challenge.availableMethods).not.toContain('totp');
    const refused = await verify(challenge.challengeToken, { code: '123456', method: 'totp' }).expect(400);
    expect(message(refused)).toContain('Authenticator app is not configured');
  });

  it('adds the authenticator app next to it: mobile codes stay main, backup codes stay', async () => {
    if (!E2E_DB_ENABLED) return;
    await freshCodes();
    // Adding needs a code from the mobile first.
    await http().post('/api/v1/auth/mfa/settings/code').set(bearer).send({}).expect(201);
    await http().post('/api/v1/auth/mfa/settings/enroll/start').set(bearer).send({ currentCode: '111111' }).expect(400);
    await freshCodes();
    await http().post('/api/v1/auth/mfa/settings/code').set(bearer).send({}).expect(201);
    const start = data<{ challengeToken: string; manualCode: string }>(await http().post('/api/v1/auth/mfa/settings/enroll/start').set(bearer).send({ currentCode: CODE }).expect(201));
    secret = start.manualCode.replace(/\s/g, '');
    const done = data<{ backupCodes: string[] | null; primary: string }>(await http().post('/api/v1/auth/mfa/settings/enroll/verify').set(bearer).send({ token: start.challengeToken, code: appCode() }).expect(201));
    expect(done).toMatchObject({ backupCodes: null, primary: 'sms' });
    expect(await status()).toMatchObject({ enabled: true, method: 'sms', mobile: true, app: true });
    const saved = await prisma.userBackupCode.count({ where: { userId, consumedAt: null } });
    expect(saved).toBeGreaterThan(0);
  });

  it('sign-in sends the mobile code and offers the app; either way signs in', async () => {
    if (!E2E_DB_ENABLED) return;
    await freshCodes();
    const first = await signIn();
    expect(first).toMatchObject({ method: 'sms', codeSent: true });
    expect(first.availableMethods).toEqual(expect.arrayContaining(['sms', 'totp', 'backup_code']));
    // Another method: the app, named as such.
    const withApp = data<Tokens>(await verify(first.challengeToken, { code: appCode(), method: 'totp' }).expect(201));
    expect(withApp.accessToken).toBeTruthy();

    // The main way, named.
    await freshCodes();
    const second = await signIn();
    expect(data<Tokens>(await verify(second.challengeToken, { code: CODE, method: 'sms' }).expect(201)).accessToken).toBeTruthy();

    // An older client names no way and gets the main one: the mobile code works, an app code does not.
    await freshCodes();
    const third = await signIn();
    const wrong = await verify(third.challengeToken, { code: appCode() }).expect(400);
    expect(message(wrong)).toContain('not correct');
    expect(reason(wrong)).toBe('CODE_WRONG');
    expect(data<Tokens>(await verify(third.challengeToken, { code: CODE }).expect(201)).accessToken).toBeTruthy();

    // A sign-in that is finished cannot be used again.
    expect(reason(await verify(third.challengeToken, { code: CODE }).expect(400))).toBe('TWO_STEP_ENDED');
  });

  it('a name that is not one of the two ways is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    await freshCodes();
    const challenge = await signIn();
    await verify(challenge.challengeToken, { code: CODE, method: 'whatsapp' }).expect(400);
  });

  it('five wrong codes as proof close the changes for a while, and the sign-in goes on', async () => {
    if (!E2E_DB_ENABLED) return;
    const change = (code: string) => http().post('/api/v1/auth/mfa/settings/backup-codes/regenerate').set(bearer).send({ code, method: 'totp' });
    for (let i = 1; i < 5; i += 1) expect(message(await change('000000').expect(400))).toContain('Invalid authenticator code.');
    expect(reason(await change('000000').expect(400))).toBe('TOO_MANY_CODES');
    expect(reason(await change(appCode()).expect(400))).toBe('TOO_MANY_CODES');

    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { lockedUntil: true } })).lockedUntil).toBeNull();
    await freshCodes();
    const challenge = await signIn();
    expect(data<Tokens>(await verify(challenge.challengeToken, { code: appCode(), method: 'totp' }).expect(201)).accessToken).toBeTruthy();

    // Once the time is over codes are taken again.
    await prisma.authChallenge.updateMany({ where: { userId, tokenHash: `two-step-tries:${userId}` }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await change(appCode()).expect(201);
  });

  it('removes the app and keeps mobile codes; the last way cannot be removed', async () => {
    if (!E2E_DB_ENABLED) return;
    await freshCodes();
    await http().post('/api/v1/auth/mfa/settings/code').set(bearer).send({}).expect(201);
    await http().post('/api/v1/auth/mfa/settings/method/remove').set(bearer).send({ remove: 'totp', code: '222222' }).expect(400);
    // The code may also come from the app, when named.
    const removed = data<{ mobile: boolean; app: boolean; method: string }>(await http().post('/api/v1/auth/mfa/settings/method/remove').set(bearer).send({ remove: 'totp', code: appCode(), method: 'totp' }).expect(201));
    expect(removed).toEqual({ mobile: true, app: false, method: 'sms' });
    expect(await status()).toMatchObject({ enabled: true, method: 'sms', mobile: true, app: false });

    await freshCodes();
    const challenge = await signIn();
    expect(challenge.availableMethods).not.toContain('totp');

    // Only one way is left: removing it is turning two-step off, not removing a way.
    await freshCodes();
    await http().post('/api/v1/auth/mfa/settings/code').set(bearer).send({}).expect(201);
    const last = await http().post('/api/v1/auth/mfa/settings/method/remove').set(bearer).send({ remove: 'sms', code: CODE }).expect(400);
    expect(message(last)).toContain('Add the other way first');
  });

  it('turning two-step off clears both ways', async () => {
    if (!E2E_DB_ENABLED) return;
    await freshCodes();
    await http().post('/api/v1/auth/mfa/settings/code').set(bearer).send({}).expect(201);
    await http().post('/api/v1/auth/mfa/settings/disable').set(bearer).send({ code: CODE }).expect(201);
    expect(await status()).toMatchObject({ enabled: false, mobile: false, app: false, method: null });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaSecretEncrypted: true, mfaEnabled: true } });
    expect(row).toEqual({ mfaSecretEncrypted: null, mfaEnabled: false });
  });
});
