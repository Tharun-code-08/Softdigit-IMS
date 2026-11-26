import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, OnboardingStage, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type MobileAuth = { accessToken: string; refreshToken: string };

/**
 * Mobile roadmap A2 over real HTTP: the phone app reaches the onboarding writes and signs its
 * other devices out with its bearer token alone (no Origin, no cookies), while a browser
 * request (Origin or Referer, or any session / CSRF cookie) still needs the double-submit pair.
 */
describe('Native bearer requests and CSRF (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  const created: string[] = [];
  const password = 'Nb-Native-Pass-2026!';
  const email = `nb-person-${randomUUID().slice(0, 8)}@e2e.local`;
  const webOrigin = process.env.WEB_ORIGIN?.split(',')[0]?.trim() || 'http://127.0.0.1:5200';
  const previousRoles = process.env.MFA_REQUIRED_ROLES;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const login = async () => unwrap<MobileAuth>((await http().post('/api/v1/auth/mobile/login').send({ email, password }).expect(201)).body) as MobileAuth;
  const sidOf = (refreshToken: string): string => JSON.parse(Buffer.from(refreshToken.split('.')[1], 'base64url').toString()).sid;
  const setStage = (stage: OnboardingStage) => prisma.user.update({ where: { id: userId }, data: { onboardingStage: stage } });
  const stage = async () => (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).onboardingStage;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tag = randomUUID().slice(0, 6).toUpperCase();
    const company = await prisma.company.create({ data: { companyCode: `NB${tag}`, companyName: `Native ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `NB-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `nb-${tag.toLowerCase()}@e2e.local` } });
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    userId = (await prisma.user.create({ data: { name: 'Native person', email, passwordHash: await bcrypt.hash(password, 4), roleId: owner.id, shopId: shop.id } })).id;
  });

  afterAll(async () => {
    if (previousRoles === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = previousRoles;
    if (!app) return;
    await prisma.session.deleteMany({ where: { userId } });
    await prisma.signupSurvey.deleteMany({ where: { userId } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('the phone app saves the "about you" step with its bearer token alone', async () => {
    if (!E2E_DB_ENABLED) return;
    await setStage(OnboardingStage.PROFILE);
    const { accessToken } = await login();
    await http().put('/api/v1/welcome/profile').set('Authorization', `Bearer ${accessToken}`).send({ skip: true }).expect(200);
    expect(await stage()).toBe(OnboardingStage.PLAN);
  });

  it('a browser request without the CSRF pair is refused, whatever its token', async () => {
    if (!E2E_DB_ENABLED) return;
    await setStage(OnboardingStage.PROFILE);
    const { accessToken } = await login();
    const bearer = `Bearer ${accessToken}`;
    const withOrigin = await http().put('/api/v1/welcome/profile').set({ Authorization: bearer, Origin: webOrigin }).send({ skip: true });
    expect(withOrigin.status).toBe(403);
    expect(JSON.stringify(withOrigin.body)).toContain('CSRF');
    await http().put('/api/v1/welcome/profile').set({ Authorization: bearer, Referer: `${webOrigin}/welcome/about` }).send({ skip: true }).expect(403);
    await http().put('/api/v1/welcome/profile').set({ Authorization: bearer, Cookie: 'session_id=anything' }).send({ skip: true }).expect(403);
    await http().put('/api/v1/welcome/profile').set({ Authorization: bearer, Origin: 'https://evil.example', 'X-CSRF-Token': 't' }).set('Cookie', 'csrf_token=t').send({ skip: true }).expect(403);
    expect(await stage()).toBe(OnboardingStage.PROFILE);
  });

  it('the website keeps working with the CSRF pair', async () => {
    if (!E2E_DB_ENABLED) return;
    await setStage(OnboardingStage.PROFILE);
    const { accessToken } = await login();
    await http()
      .put('/api/v1/welcome/profile')
      .set({ Authorization: `Bearer ${accessToken}`, Origin: webOrigin, 'X-CSRF-Token': 'pair-123', Cookie: 'csrf_token=pair-123' })
      .send({ skip: true })
      .expect(200);
    expect(await stage()).toBe(OnboardingStage.PLAN);
  });

  it('without a token the route is refused before any CSRF question', async () => {
    if (!E2E_DB_ENABLED) return;
    await http().put('/api/v1/welcome/profile').send({ skip: true }).expect(401);
  });

  it('the phone app signs another of its devices out; a browser needs the CSRF pair', async () => {
    if (!E2E_DB_ENABLED) return;
    await setStage(OnboardingStage.DONE);
    const here = await login();
    const other = await login();
    const third = await login();
    const bearer = `Bearer ${here.accessToken}`;

    await http().delete(`/api/v1/auth/sessions/${sidOf(other.refreshToken)}`).set('Authorization', bearer).expect(200);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: sidOf(other.refreshToken) } })).revokedAt).not.toBeNull();

    await http().delete(`/api/v1/auth/sessions/${sidOf(third.refreshToken)}`).set({ Authorization: bearer, Origin: webOrigin }).expect(403);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: sidOf(third.refreshToken) } })).revokedAt).toBeNull();
  });
});
