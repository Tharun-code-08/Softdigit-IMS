import { createHash, randomBytes, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { GoogleIdentityService, type VerifiedGoogleIdentity } from '../src/modules/auth/google-identity.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type Company = { companyId: string; shopId: string; ownerId: string };
type SessionUser = { id: string; email: string; companyId: string | null; role: string; workspaces?: Array<{ companyId: string; active: boolean }> };
type SignedIn = { accessToken: string; refreshToken: string; deviceToken?: string; user: SessionUser };

const PASSWORD = 'Mi-Invite-Pass-2026!';
const RETURN = 'retailims://auth/google';

/**
 * Mobile roadmap A9 over real HTTP: invitations in the phone app. A new person accepts with a
 * password (no captcha: the emailed token is the proof, while the website keeps its captcha); a
 * person signed in on the phone as the invited email joins and switches; Google accepts an
 * invitation only with the invited email. The website's rules hold: once, before expiry, for
 * that email, within the plan's seats.
 */
describe('Phone app: invitations (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: Company;
  let b: Company;
  let full: Company;
  const created: string[] = [];
  const emails: string[] = [];
  const saved: Record<string, string | undefined> = {};
  const tag = randomUUID().slice(0, 6).toLowerCase();
  let deviceSeq = 0;
  let identity: VerifiedGoogleIdentity;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const phoneApp = (deviceId = `device-mi-${tag}-${++deviceSeq}`) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel%208' });
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const message = (res: request.Response) => JSON.stringify(res.body);
  const hash = (token: string) => createHash('sha256').update(token).digest('hex');
  const email = (who: string) => { const e = `mi-${who}-${tag}@e2e.local`; emails.push(e); return e; };

  async function createCompany(plan: SubscriptionPlan = SubscriptionPlan.PLUS): Promise<Company> {
    const t = randomUUID().slice(0, 8).toUpperCase();
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const company = await prisma.company.create({ data: { companyCode: `MI-${t}`, companyName: `Invite ${t}`, subscriptionPlan: plan, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `MI-${t}`, shopName: `Shop ${t}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `mi-shop-${t.toLowerCase()}@e2e.local` } });
    const user = await prisma.user.create({ data: { name: `Owner ${t}`, email: email(`owner-${t.toLowerCase()}`), passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: owner.id, shopId: shop.id } });
    return { companyId: company.id, shopId: shop.id, ownerId: user.id };
  }

  async function invitation(to: Company, address: string, roleName: RoleName = RoleName.SALES, expiresInMs = 864e5) {
    const token = randomBytes(32).toString('base64url');
    const role = await prisma.role.findFirstOrThrow({ where: { name: roleName } });
    await prisma.userInvitation.create({ data: { email: address, name: 'Invited person', roleId: role.id, shopId: to.shopId, invitedById: to.ownerId, tokenHash: hash(token), expiresAt: new Date(Date.now() + expiresInMs) } });
    return token;
  }

  const accept = (token: string, password = PASSWORD, headers: Record<string, string> = phoneApp()) =>
    http().post('/api/v1/auth/mobile/invite/accept').set(headers).send({ token, password, name: 'New Person' });
  async function phoneSignIn(address: string, deviceId = `device-mi-${tag}-${++deviceSeq}`) {
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(phoneApp(deviceId)).send({ email: address, password: PASSWORD }).expect(201));
    return { ...signedIn, deviceId };
  }
  // A phone session refreshes only from its own device, so joining sends that device's headers.
  const join = (session: SignedIn & { deviceId: string }, token: string, headers: Record<string, string> = phoneApp(session.deviceId)) =>
    http().post('/api/v1/auth/mobile/invite/join').set(headers).set('Authorization', `Bearer ${session.accessToken}`).send({ token, refreshToken: session.refreshToken });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    // A captcha is configured: the website's form must still ask for it, the phone app must not.
    const env = { MFA_REQUIRED_ROLES: '', TURNSTILE_SECRET_KEY: 'e2e-turnstile-secret', GOOGLE_CLIENT_ID: 'e2e-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'e2e-secret', GOOGLE_REDIRECT_URI: 'http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback', APP_BASE_URL: 'http://localhost:5173' };
    for (const [key, value] of Object.entries(env)) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    jest.spyOn(app.get(GoogleIdentityService), 'exchange').mockImplementation(async () => identity);
    a = await createCompany();
    b = await createCompany();
    full = await createCompany(SubscriptionPlan.TRIAL); // two seats (the trial's limit): the owner and one more
    const seatRole = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    await prisma.user.create({ data: { name: 'Second seat', email: email('secondseat'), passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: seatRole.id, shopId: full.shopId } });
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    const ids = (await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })).map((u) => u.id);
    await prisma.userInvitation.deleteMany({ where: { shop: { companyId: { in: created } } } });
    await prisma.signupIntent.deleteMany({ where: { OR: [{ userId: { in: ids } }, { appDeviceId: { startsWith: `device-mi-${tag}` } }] } });
    await prisma.oAuthAccount.deleteMany({ where: { userId: { in: ids } } });
    await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.companyMembership.deleteMany({ where: { OR: [{ companyId: { in: created } }, { userId: { in: ids } }] } });
    await deleteTestCompanies(prisma, created);
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('a new person accepts in the phone app with a password, without the captcha the website asks for', async () => {
    if (!E2E_DB_ENABLED) return;
    const address = email('new');
    const token = await invitation(b, address, RoleName.SALES);
    // The website's form still needs the captcha.
    expect(message(await http().post('/api/v1/auth/invite/accept').send({ token, password: PASSWORD }).expect(400))).toContain('Captcha');
    // Phone app only.
    expect(message(await accept(token, PASSWORD, {}).expect(400))).toContain('phone app');
    const device = `device-mi-${tag}-new`;
    const signedIn = data<SignedIn>(await accept(token, PASSWORD, phoneApp(device)).expect(201));
    expect(signedIn.accessToken).toBeTruthy();
    expect(signedIn.refreshToken).toBeTruthy();
    expect(signedIn.deviceToken).toBeTruthy();
    expect(signedIn.user).toMatchObject({ email: address, companyId: b.companyId, role: 'SALES' });
    const session = await prisma.session.findFirstOrThrow({ where: { userId: signedIn.user.id }, orderBy: { createdAt: 'desc' } });
    expect(session).toMatchObject({ client: 'mobile-app', deviceId: device });
    // Used once.
    expect(message(await accept(token).expect(400))).toContain('expired');
  });

  it('the password follows the website rules; an email that already has an account is told to sign in', async () => {
    if (!E2E_DB_ENABLED) return;
    const token = await invitation(b, email('weak'));
    expect((await accept(token, 'short')).status).toBe(400);
    const existing = await prisma.user.findFirstOrThrow({ where: { id: a.ownerId } });
    const forExisting = await invitation(b, existing.email);
    expect(message(await accept(forExisting).expect(409))).toContain('Sign in');
  });

  it('an expired invitation is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const token = await invitation(b, email('expired'), RoleName.SALES, -1000);
    expect(message(await accept(token).expect(400))).toContain('expired');
  });

  it('a workspace with no free seat cannot take the new person', async () => {
    if (!E2E_DB_ENABLED) return;
    const address = email('noseat');
    const token = await invitation(full, address);
    expect((await accept(token)).status).toBeGreaterThanOrEqual(400);
    expect(await prisma.user.count({ where: { email: address } })).toBe(0);
  });

  it('signed in on the phone as the invited email: joins and switches; another email is refused; once only', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await prisma.user.findFirstOrThrow({ where: { id: a.ownerId } });
    const token = await invitation(b, owner.email, RoleName.INVENTORY_MANAGER);
    const session = await phoneSignIn(owner.email);
    expect(session.user.companyId).toBe(a.companyId);
    // Phone app only.
    expect(message(await join(session, token, {}).expect(400))).toContain('phone app');
    // Someone else signed in cannot use it.
    const other = await prisma.user.findFirstOrThrow({ where: { id: b.ownerId } });
    const otherSession = await phoneSignIn(other.email);
    expect(message(await join(otherSession, token).expect(403))).toContain('This invitation is for');
    const joined = data<SignedIn>(await join(session, token).expect(201));
    expect(joined.user.companyId).toBe(b.companyId);
    expect(joined.user.role).toBe('INVENTORY_MANAGER');
    expect(joined.refreshToken).toBeTruthy();
    expect(joined.user.workspaces?.map((w) => w.companyId).sort()).toEqual([a.companyId, b.companyId].sort());
    // Used once (with the new session).
    expect((await join({ ...joined, deviceId: session.deviceId }, token)).status).toBeGreaterThanOrEqual(400);
  });

  async function googleInvite(who: VerifiedGoogleIdentity, inviteToken: string, deviceId: string) {
    const verifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
    const started = data<{ beginUrl: string }>(await http().post('/api/v1/auth/mobile/google/start').set(phoneApp(deviceId)).send({ purpose: 'invite', inviteToken, codeChallenge, returnUrl: RETURN }).expect(201));
    const u = new URL(started.beginUrl);
    const begin = await http().get(u.pathname + u.search).expect(302);
    identity = who;
    const state = new URL(begin.headers.location).searchParams.get('state');
    const back = await http().get(`/api/v1/auth/onboarding/google/callback?state=${state}&code=stand-in`).set('Cookie', begin.headers['set-cookie']).expect(200);
    const link = new URL(/href="([^"]+)"/.exec(back.text)![1].replace(/&amp;/g, '&'));
    return { code: link.searchParams.get('code'), error: link.searchParams.get('error'), verifier };
  }

  it('Continue with Google accepts an invitation only with the invited email', async () => {
    if (!E2E_DB_ENABLED) return;
    // A start with a bad invitation is refused before Google.
    const verifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
    expect((await http().post('/api/v1/auth/mobile/google/start').set(phoneApp()).send({ purpose: 'invite', inviteToken: 'x'.repeat(40), codeChallenge, returnUrl: RETURN })).status).toBe(400);

    const address = email('google');
    const token = await invitation(b, address, RoleName.SALES);
    // Another Google account: back to the app with the reason; nothing created, invitation unused.
    const wrong = await googleInvite({ subject: `sub-wrong-${tag}`, email: email('google-other'), name: 'Other', picture: null }, token, `device-mi-${tag}-g1`);
    expect(wrong.code).toBeNull();
    expect(wrong.error).toBe('invite-email');
    expect(await prisma.user.count({ where: { email: address } })).toBe(0);

    const device = `device-mi-${tag}-g2`;
    const right = await googleInvite({ subject: `sub-right-${tag}`, email: address, name: 'Google Person', picture: null }, token, device);
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/mobile/google/exchange').set(phoneApp(device)).send({ code: right.code, verifier: right.verifier }).expect(201));
    expect(signedIn.user).toMatchObject({ email: address, companyId: b.companyId, role: 'SALES' });
    expect(await prisma.oAuthAccount.count({ where: { userId: signedIn.user.id, provider: 'google' } })).toBe(1);
  });
});
