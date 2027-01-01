import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type SignedIn = { accessToken: string; refreshToken: string; deviceToken: string; user: { onboardingStage?: string } };

/**
 * Mobile roadmap P6 over real HTTP: a person who just created an account in the phone app
 * (A6) finishes set-up in the app: "about you", the plan step (which knows their number is
 * verified), then the free trial with that number as the proof, without a second code.
 */
describe('Phone app: survey, plan and free trial after sign-up (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const emails: string[] = [];
  const saved: Record<string, string | undefined> = {};
  let deviceSeq = 0;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const phoneApp = () => ({ 'X-Client': 'mobile-app', 'X-Device-Id': `device-tv-${tag}-${++deviceSeq}` });
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const number = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

  async function signUp(label: string, phone = number()) {
    const device = phoneApp();
    const email = `tv-${label}-${tag}@e2e.local`;
    emails.push(email);
    const post = (path: string, body: object) => http().post(`/api/v1/auth/mobile/signup/${path}`).set(device).send(body);
    const started = data<{ ticket: string }>(await post('start', { name: 'Ravi Kumar', email, agreedToTerms: true }).expect(201));
    await post('email/verify', { ticket: started.ticket, code: '000000' }).expect(201);
    const sent = data<{ phoneTicket: string }>(await post('phone/start', { ticket: started.ticket, phone }).expect(201));
    const auth = data<SignedIn>(await post('phone/verify', { ticket: started.ticket, phoneTicket: sent.phoneTicket, code: '000000' }).expect(201));
    return { device, auth: { ...device, Authorization: `Bearer ${auth.accessToken}` }, refreshToken: auth.refreshToken, email, phone };
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['OTP_PROVIDER', 'OTP_DUMMY_CODE', 'MFA_REQUIRED_ROLES', 'SIGNUP_ENABLED']) saved[key] = process.env[key];
    process.env.OTP_PROVIDER = 'dummy';
    process.env.OTP_DUMMY_CODE = '000000';
    process.env.MFA_REQUIRED_ROLES = '';
    delete process.env.SIGNUP_ENABLED;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    const claims = await prisma.trialClaim.findMany({ where: { userId: { in: ids } }, select: { companyId: true } });
    const companies = claims.map((c) => c.companyId);
    await prisma.trialClaim.deleteMany({ where: { userId: { in: ids } } });
    await prisma.phoneVerification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { deviceId: { startsWith: `device-tv-${tag}` } }] } });
    await prisma.signupVerification.deleteMany({ where: { email: { in: emails } } });
    await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userConsent.deleteMany({ where: { userId: { in: ids } } });
    await prisma.signupSurvey.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.companyMembership.deleteMany({ where: { userId: { in: ids } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('about you → plan (number already verified) → free trial with that number, no second code', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await signUp('trial');
    // Until set-up is done the session reaches only the set-up routes.
    await http().get('/api/v1/products').set(person.auth).expect(403);

    await http().put('/api/v1/welcome/profile').set(person.auth).send({ jobRole: 'owner', businessSize: '1-5' }).expect((res) => {
      if (res.status >= 300) throw new Error(`profile ${res.status} ${JSON.stringify(res.body)}`);
    });
    const plan = data<{ stage: string; trial: { available: boolean; eligible: boolean; phoneVerified: boolean; phoneMasked: string } }>(
      await http().get('/api/v1/welcome/plan').set(person.auth).expect(200),
    );
    expect(plan.trial).toMatchObject({ available: true, eligible: true, phoneVerified: true, phoneMasked: `+91••••••${person.phone.slice(-4)}` });

    const sentBefore = await prisma.phoneVerification.count({ where: { phoneE164: `+91${person.phone}` } });
    const done = data<{ stage: string; companyId: string }>(
      await http().post('/api/v1/welcome/trial/verified-phone').set(person.auth).send({ agreedToTerms: true }).expect(201),
    );
    expect(done.stage).toBe('DONE');
    expect(await prisma.phoneVerification.count({ where: { phoneE164: `+91${person.phone}` } })).toBe(sentBefore);
    expect(await prisma.trialClaim.findUniqueOrThrow({ where: { phoneE164: `+91${person.phone}` } })).toMatchObject({ companyId: done.companyId });
    expect((await prisma.company.findUniqueOrThrow({ where: { id: done.companyId } })).subscriptionPlan).toBe('TRIAL');
    // Repeating it creates nothing.
    expect(data<{ companyId: string }>(await http().post('/api/v1/welcome/trial/verified-phone').set(person.auth).send({ agreedToTerms: true }).expect(201)).companyId).toBe(done.companyId);

    // A refresh moves the phone session into the new workspace.
    const refreshed = data<{ accessToken: string; user: { onboardingStage?: string } }>(
      await http().post('/api/v1/auth/mobile/refresh').set(person.device).send({ refreshToken: person.refreshToken }).expect(201),
    );
    expect(refreshed.user.onboardingStage).toBe('DONE');
    await http().get('/api/v1/products').set({ ...person.device, Authorization: `Bearer ${refreshed.accessToken}` }).expect(200);
  });

  // What a sign-up with Google does in the app: no proven number yet, so a code to one, with no browser captcha to answer.
  it('starts the trial with a code to a mobile number, and no captcha for the app', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await signUp('code');
    await http().put('/api/v1/welcome/profile').set(person.auth).send({}).expect((res) => {
      if (res.status >= 300) throw new Error(`profile ${res.status}`);
    });
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    const captcha = jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => (key === 'TURNSTILE_SECRET_KEY' ? 'e2e-captcha-secret' : (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest))) as typeof config.get);
    const mobile = number();
    try {
      await http().post('/api/v1/welcome/trial/start').set(person.auth).send({ mobile }).expect(201);
    } finally {
      captcha.mockRestore();
    }
    const done = data<{ stage: string }>(await http().post('/api/v1/welcome/trial/verify').set(person.auth).send({ mobile, code: '000000', agreedToTerms: true }).expect(201));
    expect(done.stage).toBe('DONE');
  });

  it('needs the terms accepted', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await signUp('terms');
    await http().put('/api/v1/welcome/profile').set(person.auth).send({}).expect((res) => {
      if (res.status >= 300) throw new Error(`profile ${res.status}`);
    });
    await http().post('/api/v1/welcome/trial/verified-phone').set(person.auth).send({ agreedToTerms: false }).expect(400);
  });
});
