import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { RazorpayService } from '../src/modules/billing/razorpay.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

/**
 * Paying at sign-up, through the real app and all its guards (only Razorpay is stood in). The first checkout
 * makes a placeholder workspace that looks like an ended trial until the money arrives; the read-only guard
 * for ended plans must not stop that person from paying, changing plan or starting the free trial instead.
 */
describe('Sign-up: paying for a plan after a checkout was opened (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const emails: string[] = [];
  const saved: Record<string, string | undefined> = {};
  let deviceSeq = 0;
  let orderSeq = 0;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const number = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

  /** A new person at the plan step: signed up (phone app route, no captcha), profile skipped. */
  async function newPerson(label: string) {
    const device = { 'X-Client': 'mobile-app', 'X-Device-Id': `device-ps-${tag}-${++deviceSeq}` };
    const email = `ps-${label}-${tag}@e2e.local`;
    emails.push(email);
    const phone = number();
    const post = (path: string, body: object) => http().post(`/api/v1/auth/mobile/signup/${path}`).set(device).send(body);
    const started = data<{ ticket: string }>(await post('start', { name: 'Asha Rao', email, agreedToTerms: true }).expect(201));
    await post('email/verify', { ticket: started.ticket, code: '000000' }).expect(201);
    const sent = data<{ phoneTicket: string }>(await post('phone/start', { ticket: started.ticket, phone }).expect(201));
    const signedIn = data<{ accessToken: string }>(await post('phone/verify', { ticket: started.ticket, phoneTicket: sent.phoneTicket, code: '000000' }).expect(201));
    const auth = { ...device, Authorization: `Bearer ${signedIn.accessToken}` };
    const profile = await http().put('/api/v1/welcome/profile').set(auth).send({ skip: true });
    expect(profile.status).toBeLessThan(300);
    return { auth, email };
  }

  const send = (auth: Record<string, string>, path: string, body: object = {}) => http().post(`/api/v1/welcome/${path}`).set(auth).send(body);
  const ok = (res: request.Response) => {
    if (res.status >= 300) throw new Error(`${res.req.path} ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  };
  const companyOf = async (email: string) =>
    (await prisma.companyMembership.findFirstOrThrow({ where: { user: { email } }, include: { company: true } })).company;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['OTP_PROVIDER', 'OTP_DUMMY_CODE', 'MFA_REQUIRED_ROLES', 'SIGNUP_ENABLED', 'SUBSCRIPTION_READ_ONLY_ENFORCED']) saved[key] = process.env[key];
    process.env.OTP_PROVIDER = 'dummy';
    process.env.OTP_DUMMY_CODE = '000000';
    process.env.MFA_REQUIRED_ROLES = '';
    delete process.env.SIGNUP_ENABLED;
    delete process.env.SUBSCRIPTION_READ_ONLY_ENFORCED;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const razorpay = app.get(RazorpayService);
    jest.spyOn(razorpay, 'isConfigured').mockReturnValue(true);
    jest.spyOn(razorpay, 'keyId').mockReturnValue('rzp_test_e2e');
    jest.spyOn(razorpay, 'createOrder').mockImplementation(async ({ amountPaise }) => ({ orderId: `order_ps_${tag}_${++orderSeq}`, amount: amountPaise, currency: 'INR' }) as never);
    jest.spyOn(razorpay, 'verifyPaymentSignature').mockReturnValue(true);
    jest.spyOn(razorpay, 'fetchCapturedPayment').mockResolvedValue(undefined as never);
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.restoreAllMocks();
    if (!app) return;
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    const companies = (await prisma.companyMembership.findMany({ where: { userId: { in: ids } }, select: { companyId: true } })).map((m) => m.companyId);
    await prisma.trialClaim.deleteMany({ where: { userId: { in: ids } } });
    await prisma.signupIntent.deleteMany({ where: { userId: { in: ids } } });
    await prisma.phoneVerification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { deviceId: { startsWith: `device-ps-${tag}` } }] } });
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

  it('a checkout left open can be priced again, changed, paid and confirmed', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await newPerson('pay');
    ok(await send(person.auth, 'quote', { plan: 'pro', billing: 'yearly' }));
    ok(await send(person.auth, 'checkout', { plan: 'pro', billing: 'yearly', agreedToTerms: true }));
    // The placeholder workspace now exists and looks like an ended trial.
    expect(await companyOf(person.email)).toMatchObject({ subscriptionPlan: 'TRIAL', subscriptionStatus: 'SUSPENDED' });

    // The payment window was closed: they come back.
    ok(await send(person.auth, 'quote', { plan: 'pro', billing: 'yearly' }));
    ok(await send(person.auth, 'checkout/cancel'));
    const order = data<{ order_id: string }>(ok(await send(person.auth, 'checkout', { plan: 'plus', billing: 'yearly', agreedToTerms: true })));
    const verified = data<{ stage: string }>(
      ok(await send(person.auth, 'payment/verify', { razorpay_order_id: order.order_id, razorpay_payment_id: `pay_ps_${tag}`, razorpay_signature: 'stood-in' })),
    );
    expect(verified.stage).toBe('DONE');
    expect(await companyOf(person.email)).toMatchObject({ subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE' });
  });

  it('a checkout left open does not take the free trial away', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await newPerson('trial');
    ok(await send(person.auth, 'checkout', { plan: 'pro', billing: 'yearly', agreedToTerms: true }));
    const done = data<{ stage: string }>(ok(await send(person.auth, 'trial/verified-phone', { agreedToTerms: true })));
    expect(done.stage).toBe('DONE');
    const company = await companyOf(person.email);
    expect(company).toMatchObject({ subscriptionPlan: 'TRIAL', subscriptionStatus: 'ACTIVE' });
    expect(company.trialEndsAt!.getTime()).toBeGreaterThan(Date.now());
  });
});
