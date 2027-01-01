import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingCycle, OnboardingStage, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { generateSync } from 'otplib';
import request = require('supertest');
import { signStepUpPass } from '../src/common/auth/step-up';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

const PASSWORD = 'Two-Step-Phone-2027!';
const CODE = '000000';
const WRONG = '111111';

type SignedIn = { accessToken: string; user: { id: string; onboardingStage: string } };
type Status = { enabled: boolean; method: 'sms' | 'totp' | null; mobile: boolean; app: boolean; phone: string | null; enrolledAt: string | null; channels: { sms: boolean }; testCode: string | null };
type Started = { token: string; phone: string; channel: string; testCode: string | null };
type Proven = { backupCodes: string[] | null };

/**
 * Two-step verification as the phone app sets it up and changes it, over real HTTP (local test provider, code 000000): an
 * owner who is held until it is on finishes with a code to the mobile alone; later changes need a code of a way that is on,
 * and the ones on the account also "Confirm it's you", which is asked for before the code is looked at.
 */
describe('Phone app: two-step verification by a code to the mobile (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const created: string[] = [];
  const saved: Record<string, string | undefined> = {};
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const email = `tsp-${tag}@e2e.local`;
  const deviceId = `device-tsp-${tag}`;
  const newNumber = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const masked = (number: string) => `+91${'•'.repeat(6)}${number.slice(-4)}`;
  const number = newNumber();
  let userId = '';
  let token = '';
  let secret = '';
  jest.setTimeout(120_000);

  const headers = () => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel%208', 'X-Client-Capabilities': 'onboarding', ...(token ? { Authorization: `Bearer ${token}` } : {}) });
  const confirmed = () => ({ 'X-Step-Up': signStepUpPass(app.get(ConfigService), userId, deviceId).token });
  async function post<T>(path: string, body: object, status: number, extra: Record<string, string> = {}): Promise<T> {
    const res = await request(app.getHttpServer()).post(`/api/v1/auth${path}`).set({ ...headers(), ...extra }).send(body);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? (unwrap<T>(res.body) as T) : (res.body.error as T);
  }
  const status = async () => unwrap<Status>((await request(app.getHttpServer()).get('/api/v1/auth/mfa/status').set(headers()).expect(200)).body);
  /** The wait between codes and the hourly limit are tested elsewhere; each step here starts with none sent. */
  async function sendProof() {
    await prisma.phoneVerification.deleteMany({ where: { userId } });
    return post<Started>('/mfa/settings/code', { channel: 'sms' }, 201);
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ OTP_PROVIDER: 'dummy', OTP_DUMMY_CODE: CODE, MFA_REQUIRED_ROLES: '', MFA_BACKUP_CODE_COUNT: '8' })) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    // Making the app switches the rule off for the other suites; it is read anew with each sign-in.
    process.env.MFA_REQUIRED_ROLES = 'OWNER';
    const company = await prisma.company.create({ data: { companyCode: `TSP${tag.toUpperCase()}`, companyName: `Two-step phone ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `TSP-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `tsp-shop-${tag}@e2e.local` } });
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    userId = (await prisma.user.create({ data: { name: 'Two-step phone', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: owner.id, shopId: shop.id } })).id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const ofUser = { where: { userId } };
    await prisma.phoneVerification.deleteMany(ofUser);
    await prisma.authChallenge.deleteMany(ofUser);
    await prisma.userBackupCode.deleteMany(ofUser);
    await prisma.trustedMfaDevice.deleteMany(ofUser);
    await prisma.trustedAppDevice.deleteMany(ofUser);
    await prisma.session.deleteMany(ofUser);
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('lets an owner who is held until two-step is on finish with a code to the mobile', async () => {
    if (!E2E_DB_ENABLED) return;
    const signedIn = await post<SignedIn>('/mobile/login', { email, password: PASSWORD }, 201);
    expect(signedIn.user.onboardingStage).toBe(OnboardingStage.SECURITY);
    token = signedIn.accessToken;
    expect(await status()).toMatchObject({ enabled: false, mobile: false, app: false, phone: null, channels: { sms: true } });

    const started = await post<Started>('/mfa/settings/phone/start', { phone: number, channel: 'sms' }, 201);
    expect(started).toMatchObject({ phone: masked(number), channel: 'sms', testCode: CODE });
    expect(await post('/mfa/settings/phone/verify', { token: started.token, phone: number, code: WRONG }, 400)).toMatchObject({ code: 'CODE_WRONG' });
    const done = await post<Proven>('/mfa/settings/phone/verify', { token: started.token, phone: number, code: CODE }, 201);
    expect(done.backupCodes).toHaveLength(8);

    expect(await status()).toMatchObject({ enabled: true, method: 'sms', mobile: true, app: false, phone: masked(number) });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { onboardingStage: true } })).toEqual({ onboardingStage: OnboardingStage.DONE });
    await request(app.getHttpServer()).get('/api/v1/products').set(headers()).expect(200);
  });

  it('asks whether it is the person before the code is looked at, so that the same code makes the new backup codes', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await sendProof()).toMatchObject({ phone: masked(number), channel: 'sms' });
    expect(await post('/mfa/settings/backup-codes/regenerate', { code: CODE }, 403)).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    expect((await post<Proven>('/mfa/settings/backup-codes/regenerate', { code: CODE }, 201, confirmed())).backupCodes).toHaveLength(8);
    // It was used up by that.
    expect(await post('/mfa/settings/backup-codes/regenerate', { code: CODE }, 400, confirmed())).toMatchObject({ code: 'CODE_ENDED' });
  });

  it('adds an app beside the mobile codes, which is no new set-up, and drops it again', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await status();
    await sendProof();
    const start = await post<{ challengeToken: string; manualCode: string }>('/mfa/settings/enroll/start', { currentCode: CODE }, 201);
    secret = start.manualCode.replace(/\s/g, '');
    expect((await post<Proven>('/mfa/settings/enroll/verify', { token: start.challengeToken, code: generateSync({ secret }) }, 201)).backupCodes).toBeNull();
    expect(await status()).toMatchObject({ method: 'sms', mobile: true, app: true, enrolledAt: before.enrolledAt });

    // With both ways on, the code says where it came from.
    await post('/mfa/settings/method/remove', { remove: 'totp', code: generateSync({ secret }), method: 'totp' }, 201, confirmed());
    expect(await status()).toMatchObject({ mobile: true, app: false, enrolledAt: before.enrolledAt });
  });

  it('moves the codes to another number: a new set-up, for which the old number proves the person once', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await status();
    const other = newNumber();
    await sendProof();
    // The same number is refused before the code is used up.
    await post('/mfa/settings/phone/start', { phone: number, channel: 'sms', currentCode: CODE }, 400);
    expect(await post('/mfa/settings/phone/start', { phone: other, channel: 'sms', currentCode: WRONG }, 400)).toMatchObject({ code: 'CODE_WRONG' });
    const started = await post<Started>('/mfa/settings/phone/start', { phone: other, channel: 'sms', currentCode: CODE }, 201);
    expect(started.phone).toBe(masked(other));
    expect((await post<Proven>('/mfa/settings/phone/verify', { token: started.token, phone: other, code: CODE }, 201)).backupCodes).toBeNull();
    const after = await status();
    expect(after).toMatchObject({ mobile: true, phone: masked(other) });
    expect(after.enrolledAt).not.toBe(before.enrolledAt);
  });

  it('turns off with a code to the mobile, only where the role may', async () => {
    if (!E2E_DB_ENABLED) return;
    await sendProof();
    expect(await post('/mfa/settings/disable', { code: CODE }, 403, confirmed())).toMatchObject({ message: 'Your role must keep two-step verification on.' });
    process.env.MFA_REQUIRED_ROLES = '';
    await post('/mfa/settings/disable', { code: CODE }, 201, confirmed());
    expect(await status()).toMatchObject({ enabled: false, method: null, mobile: false, app: false });
  });
});
