import { createHash, randomBytes, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, OnboardingStage, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { GoogleIdentityService, type VerifiedGoogleIdentity } from '../src/modules/auth/google-identity.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type Started = { beginUrl: string; expiresAt: string };
type Step = { ticket: string; next: 'link' | 'signup-offer'; signupAvailable: boolean; user: { name: string | null; email: string; picture: string | null } | null };
type SignedIn = { accessToken: string; refreshToken: string; deviceToken: string; user: { id: string; email: string } };
type TwoStep = { mfaRequired: true; challengeToken?: string };

const RETURN = 'retailims://auth/google';
const PASSWORD = 'Gh-Google-Pass-2026!';

/**
 * Mobile roadmap A8 over real HTTP: "Continue with Google" in the phone app. The phone starts
 * the round trip, its secure browser tab opens a single-use begin link, Google answers the
 * existing callback, the tab hands a one-time code back to the app, and the phone exchanges it
 * with its secret from the same phone. Google itself is replaced by a stand-in identity; every
 * step on this side of Google is the real one. The web flow is unchanged.
 */
describe('Phone app: Continue with Google (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const saved: Record<string, string | undefined> = {};
  const emails: string[] = [];
  let identity: VerifiedGoogleIdentity;
  let deviceSeq = 0;
  let shopId: string;
  const created: string[] = [];
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const device = () => `device-gh-${tag}-${++deviceSeq}`;
  const phoneApp = (deviceId: string) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel%208' });
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const message = (res: request.Response) => JSON.stringify(res.body);
  const email = (who: string) => { const e = `gh-${who}-${tag}@e2e.local`; emails.push(e); return e; };
  const googleIdentity = (who: string, mail = email(who)): VerifiedGoogleIdentity => ({ subject: `sub-${who}-${tag}`, email: mail, name: `Google ${who}`, picture: null });
  const pkce = () => { const verifier = randomBytes(32).toString('base64url'); return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }; };
  const pathOf = (url: string) => { const u = new URL(url); return u.pathname + u.search; };
  const appLink = (html: string) => new URL(/href="([^"]+)"/.exec(html)![1].replace(/&amp;/g, '&'));

  /** Phone → begin link → (stand-in) Google → callback; returns what the tab hands back to the app. */
  async function roundTrip(who: VerifiedGoogleIdentity, deviceId: string, purpose: 'login' | 'signup' = 'login', googleError?: string, headers = phoneApp(deviceId), returnUrl = RETURN) {
    const { verifier, challenge } = pkce();
    const started = data<Started>(await http().post('/api/v1/auth/mobile/google/start').set(headers).send({ purpose, codeChallenge: challenge, returnUrl }).expect(201));
    const begin = await http().get(pathOf(started.beginUrl)).expect(302);
    const google = new URL(begin.headers.location);
    expect(google.hostname).toBe('accounts.google.com');
    identity = who;
    const query = googleError ? `error=${googleError}` : 'code=stand-in-google-code';
    const back = await http().get(`/api/v1/auth/onboarding/google/callback?state=${google.searchParams.get('state')}&${query}`).set('Cookie', begin.headers['set-cookie']).expect(200);
    expect(back.headers['content-security-policy']).toContain("default-src 'none'");
    const link = appLink(back.text);
    expect(`${link.protocol}//${link.host}${link.pathname}`).toBe(returnUrl);
    return { page: back.text, code: link.searchParams.get('code'), error: link.searchParams.get('error'), verifier, beginUrl: started.beginUrl, cookie: begin.headers['set-cookie'] as unknown as string[] };
  }
  const exchange = (code: string, verifier: string, deviceId: string, headers = phoneApp(deviceId)) => http().post('/api/v1/auth/mobile/google/exchange').set(headers).send({ code, verifier });

  async function passwordUser(who: string, extra: { mfaEnabled?: boolean } = {}) {
    const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    return prisma.user.create({ data: { name: `Password ${who}`, email: email(who), passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId, onboardingStage: OnboardingStage.DONE, ...extra } });
  }
  async function googleUser(who: string, extra: { mfaEnabled?: boolean } = {}) {
    const user = await passwordUser(who, extra);
    const id = googleIdentity(who, user.email);
    await prisma.oAuthAccount.create({ data: { provider: 'google', providerSubject: id.subject, verifiedEmail: user.email, userId: user.id } });
    return { user, id };
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    const env = { GOOGLE_CLIENT_ID: 'e2e-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'e2e-secret', GOOGLE_REDIRECT_URI: 'http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback', APP_BASE_URL: 'http://localhost:5173', SIGNUP_ENABLED: 'true', MFA_REQUIRED_ROLES: '' };
    for (const [key, value] of Object.entries(env)) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const company = await prisma.company.create({ data: { companyCode: `GH${tag.toUpperCase()}`, companyName: `Google hand-off ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 3600_000) } });
    created.push(company.id);
    shopId = (await prisma.shop.create({ data: { companyId: company.id, shopNumber: `GH-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `gh-shop-${tag}@e2e.local` } })).id;
    jest.spyOn(app.get(GoogleIdentityService), 'exchange').mockImplementation(async () => identity);
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const ids = (await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })).map((u) => u.id);
    await prisma.signupIntent.deleteMany({ where: { OR: [{ userId: { in: ids } }, { appDeviceId: { startsWith: `device-gh-${tag}` } }, { verifiedEmail: { in: emails } }] } });
    await prisma.oAuthAccount.deleteMany({ where: { userId: { in: ids } } });
    await prisma.authChallenge.deleteMany({ where: { userId: { in: ids } } });
    await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('offers Google to the phone app while it is configured, and only to the phone app', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(data<{ google: boolean }>(await http().get('/api/v1/auth/mobile/sign-in-options').expect(200)).google).toBe(true);
    const { challenge } = pkce();
    expect(message(await http().post('/api/v1/auth/mobile/google/start').send({ purpose: 'login', codeChallenge: challenge, returnUrl: RETURN }).expect(400))).toContain('phone app');
    expect(message(await http().post('/api/v1/auth/mobile/google/start').set({ ...phoneApp(device()), Origin: 'https://example.com' }).send({ purpose: 'login', codeChallenge: challenge, returnUrl: RETURN }).expect(400))).toContain('phone app');
  });

  it('only returns to the app: other addresses are refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const { challenge } = pkce();
    for (const returnUrl of ['https://evil.example/auth/google', 'retailims://auth/google/other', 'retailims://evil', 'javascript://auth/google', 'exp://evil.example:8081/--/auth/google?x=1']) {
      expect(message(await http().post('/api/v1/auth/mobile/google/start').set(phoneApp(device())).send({ purpose: 'login', codeChallenge: challenge, returnUrl }).expect(400))).toMatch(/not allowed|returnUrl/);
    }
    // Expo Go's address works outside production.
    expect((await http().post('/api/v1/auth/mobile/google/start').set(phoneApp(device())).send({ purpose: 'login', codeChallenge: challenge, returnUrl: 'exp://192.168.1.5:8081/--/auth/google' })).status).toBe(201);
  });

  describe('the HR app', () => {
    const HR_RETURN = 'softdigit-hr://auth/google';
    const hrApp = (deviceId: string) => ({ ...phoneApp(deviceId), 'X-Client': 'hr-app' });
    const startAt = (headers: Record<string, string>, returnUrl: string) =>
      http().post('/api/v1/auth/mobile/google/start').set(headers).send({ purpose: 'login', codeChallenge: pkce().challenge, returnUrl });

    it('gets the code at its own addresses, and neither app at those of the other', async () => {
      if (!E2E_DB_ENABLED) return;
      for (const url of [HR_RETURN, 'softdigit-hr-staging://auth/google', 'softdigit-hr-dev://auth/google']) {
        await startAt(hrApp(device()), url).expect(201);
        expect(message(await startAt(phoneApp(device()), url).expect(400))).toContain('not allowed');
      }
      for (const url of [RETURN, 'exp://192.168.1.5:8081/--/auth/google', `${HR_RETURN}/other`, 'softdigit-hr-x://auth/google']) {
        expect(message(await startAt(hrApp(device()), url).expect(400))).toContain('not allowed');
      }
    });

    it('signs in, and says with one reason that an attempt has ended', async () => {
      if (!E2E_DB_ENABLED) return;
      const { user, id } = await googleUser('hr');
      const phone = device();
      const trip = await roundTrip(id, phone, 'login', undefined, hrApp(phone), HR_RETURN);
      expect(trip.page).toContain('Going back to the HR app');
      const send = (deviceId = phone) => exchange(trip.code!, trip.verifier, deviceId, hrApp(deviceId));
      expect(message(await send(device()).expect(400))).toContain('GOOGLE_ENDED');
      const signedIn = data<SignedIn>(await send().expect(201));
      expect(signedIn.user.id).toBe(user.id);
      expect(signedIn.deviceToken).toBeTruthy();
      expect(await prisma.session.findFirstOrThrow({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } })).toMatchObject({ client: 'hr-app', deviceId: phone });
      expect(message(await send().expect(400))).toContain('GOOGLE_ENDED');
    });

    it('a wrong password is not an ended attempt; the sixth one is', async () => {
      if (!E2E_DB_ENABLED) return;
      const user = await passwordUser('hrlink');
      const phone = device();
      const trip = await roundTrip(googleIdentity('hrlink', user.email), phone, 'login', undefined, hrApp(phone), HR_RETURN);
      const step = data<Step>(await exchange(trip.code!, trip.verifier, phone, hrApp(phone)).expect(201));
      const link = (password: string) => http().post('/api/v1/auth/mobile/google/link').set(hrApp(phone)).send({ ticket: step.ticket, password });
      expect(message(await link('Wrong-Password-1!').expect(401))).not.toContain('GOOGLE_ENDED');
      await prisma.signupIntent.updateMany({ where: { appDeviceId: phone }, data: { linkAttempts: 5 } });
      expect(message(await link(PASSWORD).expect(403))).toContain('GOOGLE_ENDED');
    });
  });

  it('signs in an account Google is connected to; the code works once, only on that phone, only with its secret', async () => {
    if (!E2E_DB_ENABLED) return;
    const { user, id } = await googleUser('known');
    const phone = device();
    const trip = await roundTrip(id, phone);
    expect(trip.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Another phone, or the wrong secret: refused, and the code still works for the right phone.
    expect((await exchange(trip.code!, trip.verifier, device())).status).toBe(400);
    expect((await exchange(trip.code!, pkce().verifier, phone)).status).toBe(400);
    const signedIn = data<SignedIn>(await exchange(trip.code!, trip.verifier, phone).expect(201));
    expect(signedIn.accessToken).toBeTruthy();
    expect(signedIn.refreshToken).toBeTruthy();
    expect(signedIn.deviceToken).toBeTruthy();
    expect(signedIn.user.id).toBe(user.id);
    const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
    expect(session).toMatchObject({ client: 'mobile-app', deviceId: phone });
    expect(await prisma.trustedAppDevice.count({ where: { userId: user.id, deviceId: phone } })).toBe(1);
    // Used once.
    expect(message(await exchange(trip.code!, trip.verifier, phone).expect(400))).toContain('expired');
  });

  it('a code older than 120 seconds is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await googleUser('late');
    const phone = device();
    const trip = await roundTrip(id, phone);
    await prisma.signupIntent.updateMany({ where: { appDeviceId: phone }, data: { appCodeExpiresAt: new Date(Date.now() - 1000) } });
    expect(message(await exchange(trip.code!, trip.verifier, phone).expect(400))).toContain('expired');
  });

  it('the begin link opens once, and not after 2 minutes', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await googleUser('begin');
    const trip = await roundTrip(id, device());
    const again = await http().get(pathOf(trip.beginUrl)).expect(400);
    expect(again.text).toContain('This sign-in link has expired');
    expect(again.text).not.toContain('href=');
    const phone = device();
    const started = data<Started>(await http().post('/api/v1/auth/mobile/google/start').set(phoneApp(phone)).send({ purpose: 'login', codeChallenge: pkce().challenge, returnUrl: RETURN }).expect(201));
    await prisma.signupIntent.updateMany({ where: { appDeviceId: phone }, data: { appBeginExpiresAt: new Date(Date.now() - 1000) } });
    await http().get(pathOf(started.beginUrl)).expect(400);
  });

  it('an account with two-step gets the authenticator step', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await googleUser('twostep', { mfaEnabled: true });
    const phone = device();
    const trip = await roundTrip(id, phone);
    const result = data<TwoStep>(await exchange(trip.code!, trip.verifier, phone).expect(201));
    expect(result.mfaRequired).toBe(true);
    expect(result).not.toHaveProperty('accessToken');
  });

  it('same email as a password account: the password once connects Google, then signs in (that phone only)', async () => {
    if (!E2E_DB_ENABLED) return;
    const user = await passwordUser('link');
    const phone = device();
    const trip = await roundTrip(googleIdentity('link', user.email), phone);
    const step = data<Step>(await exchange(trip.code!, trip.verifier, phone).expect(201));
    expect(step).toMatchObject({ next: 'link', user: { email: user.email } });
    const link = (password: string, deviceId = phone) => http().post('/api/v1/auth/mobile/google/link').set(phoneApp(deviceId)).send({ ticket: step.ticket, password });
    expect((await link(PASSWORD, device())).status).toBe(401);
    expect((await link('Wrong-Password-1!')).status).toBeGreaterThanOrEqual(400);
    expect(await prisma.oAuthAccount.count({ where: { userId: user.id } })).toBe(0);
    const signedIn = data<SignedIn>(await link(PASSWORD).expect(201));
    expect(signedIn.user.id).toBe(user.id);
    expect(await prisma.oAuthAccount.count({ where: { userId: user.id, provider: 'google' } })).toBe(1);
    // The ticket is finished.
    expect((await link(PASSWORD)).status).toBeGreaterThanOrEqual(400);
  });

  it('sign-in with no account asks first; yes creates the account at the survey step', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = device();
    const id = googleIdentity('newlogin');
    const trip = await roundTrip(id, phone, 'login');
    const step = data<Step>(await exchange(trip.code!, trip.verifier, phone).expect(201));
    expect(step).toMatchObject({ next: 'signup-offer', signupAvailable: true, user: { email: id.email } });
    expect(await prisma.user.count({ where: { email: id.email } })).toBe(0);
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/mobile/google/confirm-signup').set(phoneApp(phone)).send({ ticket: step.ticket }).expect(201));
    const user = await prisma.user.findUniqueOrThrow({ where: { email: id.email } });
    expect(signedIn.user.id).toBe(user.id);
    expect(user.onboardingStage).toBe(OnboardingStage.PROFILE);
    expect(await prisma.oAuthAccount.count({ where: { userId: user.id, providerSubject: id.subject } })).toBe(1);
  });

  it('Create account with Google makes the account straight away', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = device();
    const id = googleIdentity('newsignup');
    const trip = await roundTrip(id, phone, 'signup');
    const signedIn = data<SignedIn>(await exchange(trip.code!, trip.verifier, phone).expect(201));
    const user = await prisma.user.findUniqueOrThrow({ where: { email: id.email } });
    expect(signedIn.user.id).toBe(user.id);
    expect(user.onboardingStage).toBe(OnboardingStage.PROFILE);
  });

  it('cancelling at Google goes back to the app with the reason, and nothing is signed in', async () => {
    if (!E2E_DB_ENABLED) return;
    const trip = await roundTrip(googleIdentity('cancel'), device(), 'login', 'access_denied');
    expect(trip.code).toBeNull();
    expect(trip.error).toBe('cancelled');
  });

  it('the browser tab cannot finish the sign-in itself', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await googleUser('tab');
    const trip = await roundTrip(id, device());
    const config = await http().get('/api/v1/auth/onboarding/configuration').expect(200);
    const csrf = (config.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('csrf'))!;
    const token = /=([^;]+)/.exec(csrf)![1];
    const finish = await http().post('/api/v1/auth/onboarding/finish').set('Cookie', [...trip.cookie, csrf]).set('X-CSRF-Token', token).send({});
    expect(finish.status).toBeGreaterThanOrEqual(400);
  });

  it('the web Google flow is unchanged: its callback still returns to the website', async () => {
    if (!E2E_DB_ENABLED) return;
    const config = await http().get('/api/v1/auth/onboarding/configuration').expect(200);
    const cookies = config.headers['set-cookie'] as unknown as string[];
    const csrf = cookies.find((c) => c.startsWith('csrf'))!;
    const token = /=([^;]+)/.exec(csrf)![1];
    const started = await http().post('/api/v1/auth/onboarding/intent').set('Cookie', csrf).set('X-CSRF-Token', token).send({ purpose: 'login' }).expect(201);
    const state = new URL(data<{ authorizationUrl: string }>(started).authorizationUrl).searchParams.get('state');
    identity = googleIdentity('web');
    const back = await http().get(`/api/v1/auth/onboarding/google/callback?state=${state}&code=stand-in-google-code`).set('Cookie', started.headers['set-cookie']).expect(302);
    expect(back.headers.location).toBe('http://localhost:5173/signup/google/continue');
  });
});
