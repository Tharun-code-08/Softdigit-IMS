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

type Started = { ticket: string; emailMasked: string; expiresAt: string; testMode: boolean };
type PhoneSent = { phoneTicket: string; phoneMasked: string; expiresAt: string; testMode: boolean };
type SignedIn = { accessToken: string; refreshToken: string; deviceToken: string; user: { onboardingStage?: string } };

/**
 * Mobile roadmap A6 over real HTTP: creating an account in the phone app, email first and then
 * the number (local test provider: code 000000 for both). The account is created only after
 * both proofs, at the survey step, with its number verified; an email or number that already
 * has an account is reported only to whoever proved it, and nothing is merged.
 */
describe('Phone app: create an account (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const created: string[] = [];
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const number = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const emails: string[] = [];
  const email = (label: string) => {
    const value = `su-${label}-${tag}@e2e.local`;
    emails.push(value);
    return value;
  };
  const existing = { id: '', email: '', phone: '' };
  const saved: Record<string, string | undefined> = {};
  let deviceSeq = 0;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const phoneApp = (deviceId = `device-su-${tag}-${++deviceSeq}`) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel%208' });
  const post = (path: string, body: object, headers: Record<string, string>) => http().post(`/api/v1/auth/mobile/signup/${path}`).set(headers).send(body);
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const message = (res: request.Response) => JSON.stringify(res.body);

  /** Steps 1–3 for a fresh device: returns the tickets, ready for the text-message code. */
  async function upToPhone(address: string, phone: string, device = phoneApp()) {
    const started = data<Started>(await post('start', { name: 'Asha Rao', email: address, agreedToTerms: true }, device).expect(201));
    await post('email/verify', { ticket: started.ticket, code: '000000' }, device).expect(201);
    const sent = data<PhoneSent>(await post('phone/start', { ticket: started.ticket, phone }, device).expect(201));
    return { device, ticket: started.ticket, phoneTicket: sent.phoneTicket };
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
    const company = await prisma.company.create({ data: { companyCode: `SU${tag.toUpperCase()}`, companyName: `Sign-up ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `SU-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `su-shop-${tag}@e2e.local` } });
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    existing.email = email('existing');
    existing.phone = number();
    const person = await prisma.user.create({ data: { name: 'Existing person', email: existing.email, passwordHash: await bcrypt.hash(randomUUID(), 4), roleId: owner.id, shopId: shop.id, phoneE164: `+91${existing.phone}`, phoneVerifiedAt: new Date() } });
    existing.id = person.id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    await prisma.phoneVerification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { deviceId: { startsWith: `device-su-${tag}` } }] } });
    await prisma.signupVerification.deleteMany({ where: { email: { in: emails } } });
    await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userConsent.deleteMany({ where: { userId: { in: ids } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('is for the phone app only', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(message(await http().post('/api/v1/auth/mobile/signup/start').send({ name: 'A', email: email('web'), agreedToTerms: true }).expect(400))).toContain('phone app');
  });

  it('creates the account after the email and the number are proved: survey step, number verified, signed in, phone remembered', async () => {
    if (!E2E_DB_ENABLED) return;
    const device = phoneApp();
    const address = email('new');
    const phone = number();
    const started = data<Started>(await post('start', { name: '  Asha   Rao ', email: address.toUpperCase(), agreedToTerms: true, marketingOptIn: true }, device).expect(201));
    expect(started).toMatchObject({ emailMasked: `su•••@e2e.local`, testMode: true });

    // The number cannot be sent a code before the email is proved.
    expect(message(await post('phone/start', { ticket: started.ticket, phone }, device).expect(400))).toContain('Confirm your email');
    // The sign-up is tied to this phone.
    expect(message(await post('email/verify', { ticket: started.ticket, code: '000000' }, phoneApp()).expect(400))).toContain('expired');
    expect(message(await post('email/verify', { ticket: started.ticket, code: '123456' }, device).expect(400))).toContain('not correct');
    expect(data(await post('email/verify', { ticket: started.ticket, code: '000000' }, device).expect(201))).toMatchObject({ next: 'phone' });

    const sent = data<PhoneSent>(await post('phone/start', { ticket: started.ticket, phone }, device).expect(201));
    expect(sent.phoneMasked).toBe(`+91••••••${phone.slice(-4)}`);
    expect(await prisma.user.count({ where: { email: address } })).toBe(0);
    expect(message(await post('phone/verify', { ticket: started.ticket, phoneTicket: sent.phoneTicket, code: '111111' }, device).expect(400))).toContain('not correct');

    const auth = data<SignedIn>(await post('phone/verify', { ticket: started.ticket, phoneTicket: sent.phoneTicket, code: '000000' }, device).expect(201));
    expect(auth.accessToken).toBeTruthy();
    expect(auth.deviceToken).toBeTruthy();
    expect(auth.user.onboardingStage).toBe('PROFILE');
    const user = await prisma.user.findUniqueOrThrow({ where: { email: address } });
    expect(user).toMatchObject({ name: 'Asha Rao', phoneE164: `+91${phone}`, onboardingStage: 'PROFILE' });
    expect(user.phoneVerifiedAt).toBeInstanceOf(Date);
    expect(await prisma.userConsent.findFirst({ where: { userId: user.id } })).toMatchObject({ marketingOptIn: true });
    // The ticked box is also the person's ask for the Control Center's news and offers, with where it was given.
    expect(user).toMatchObject({ marketingOptIn: true, marketingOptInSource: 'signup' });
    expect(user.marketingOptInAt).toBeInstanceOf(Date);
    const sid = JSON.parse(Buffer.from(auth.refreshToken.split('.')[1], 'base64url').toString()).sid;
    expect(await prisma.session.findUniqueOrThrow({ where: { id: sid } })).toMatchObject({ client: 'mobile-app', authMethod: 'phone' });

    // Done once: replaying the last step creates nothing more.
    expect(message(await post('phone/verify', { ticket: started.ticket, phoneTicket: sent.phoneTicket, code: '000000' }, device).expect(400))).toContain('expired');
    expect(await prisma.user.count({ where: { email: address } })).toBe(1);

    // The new number signs in on this (remembered) phone straight away.
    const remembered = { ...device, 'X-Device-Token': auth.deviceToken };
    const signIn = data<{ ticket: string }>(await http().post('/api/v1/auth/mobile/phone/start').set(remembered).send({ phone }).expect(201));
    expect(data<SignedIn>(await http().post('/api/v1/auth/mobile/phone/verify').set(remembered).send({ ticket: signIn.ticket, code: '000000' }).expect(201)).accessToken).toBeTruthy();
  });

  it('an email that already has an account is told so after its code, and nothing is created', async () => {
    if (!E2E_DB_ENABLED) return;
    const device = phoneApp();
    // The first answer is the same as for a new email.
    const started = data<Started>(await post('start', { name: 'Someone', email: existing.email, agreedToTerms: true }, device).expect(201));
    expect(Object.keys(started).sort()).toEqual(['emailMasked', 'expiresAt', 'testMode', 'ticket']);
    const res = await post('email/verify', { ticket: started.ticket, code: '000000' }, device).expect(409);
    expect(res.body.error?.code ?? res.body.code).toBe('EMAIL_HAS_ACCOUNT');
    expect(message(res)).toContain('Sign in with Google or your password');
    expect(message(await post('phone/start', { ticket: started.ticket, phone: number() }, device).expect(400))).toContain('expired');
    expect(await prisma.user.count({ where: { email: existing.email } })).toBe(1);
  });

  it('a number that already has an account is told so after its text-message code, and nothing is created', async () => {
    if (!E2E_DB_ENABLED) return;
    const address = email('dupnumber');
    const flow = await upToPhone(address, existing.phone);
    const res = await post('phone/verify', { ticket: flow.ticket, phoneTicket: flow.phoneTicket, code: '000000' }, flow.device).expect(409);
    expect(res.body.error?.code ?? res.body.code).toBe('NUMBER_HAS_ACCOUNT');
    expect(await prisma.user.count({ where: { email: address } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: existing.id } })).email).toBe(existing.email);
  });

  it('limits codes to one email address: the sixth within an hour is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const address = email('limit');
    for (let i = 0; i < 5; i++) await post('start', { name: 'Limit', email: address, agreedToTerms: true }, phoneApp()).expect(201);
    expect(message(await post('start', { name: 'Limit', email: address, agreedToTerms: true }, phoneApp()).expect(429))).toContain('sent to this email');
  });

  it('needs the terms accepted', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(message(await post('start', { name: 'No terms', email: email('terms'), agreedToTerms: false }, phoneApp()).expect(400))).toContain('terms');
  });
});
