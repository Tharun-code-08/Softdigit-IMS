import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { BillingCycle, OnboardingStage, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { generateSync } from 'otplib';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';

const PASSWORD = 'E2eStage@123';

/**
 * Owner/admin MFA requirement and the onboarding stage guard, end to end:
 * sign-in holds an owner without an authenticator at SECURITY, the API refuses
 * tenant routes until enrollment, and enrollment returns them to where they were.
 */
describe('Onboarding stage guard and owner MFA requirement (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const created: string[] = [];
  const previousRoles = process.env.MFA_REQUIRED_ROLES;

  const createTenant = async (role: RoleName = RoleName.OWNER) => {
    const roleRow = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const suffix = randomUUID().slice(0, 8);
    const company = await prisma.company.create({
      data: {
        companyCode: `OS-${suffix}`.toUpperCase(),
        companyName: `Onboarding stage ${suffix}`,
        subscriptionPlan: SubscriptionPlan.PLUS,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        billingCycle: BillingCycle.YEARLY,
        subscriptionEndsAt: new Date(Date.now() + 365 * 24 * 3600 * 1000),
      },
    });
    created.push(company.id);
    const shop = await prisma.shop.create({
      data: {
        companyId: company.id,
        shopNumber: `OS-${suffix}`.toUpperCase(),
        shopName: `Shop ${suffix}`,
        address: 'n/a',
        contactPerson: 'n/a',
        mobile: '0000000000',
        email: `shop-${suffix}@e2e.local`,
      },
    });
    const email = `${role.toLowerCase()}-${suffix}@e2e.local`;
    const user = await prisma.user.create({
      data: { name: `User ${suffix}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: roleRow.id, shopId: shop.id, isActive: true },
    });
    return { userId: user.id, email };
  };

  const signIn = async (email: string) => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(201);
    return unwrap<{ accessToken: string; user: { onboardingStage: OnboardingStage } }>(res.body);
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => { process.env.MFA_REQUIRED_ROLES = 'OWNER,ADMIN'; });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    if (previousRoles === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = previousRoles;
    // Best effort: requests by these tenants leave append-only usage events
    // that keep the company rows, as in the other fixtures of this suite.
    await prisma.company.deleteMany({ where: { id: { in: created } } }).catch(() => undefined);
    await app.close();
  });

  it('holds an owner without MFA at SECURITY, refuses tenant routes, and returns them to DONE after enrollment', async () => {
    if (!E2E_DB_ENABLED) return;
    const { userId, email } = await createTenant();
    const session = await signIn(email);
    expect(session.user.onboardingStage).toBe(OnboardingStage.SECURITY);
    const api = () => authed(app, session.accessToken);

    for (const path of ['/api/v1/products', '/api/v1/purchase-orders', '/api/v1/users']) {
      const res = await api().get(path).expect(403);
      expect(res.body.error).toEqual(expect.objectContaining({ code: 'ONBOARDING_INCOMPLETE', details: { stage: 'SECURITY' } }));
    }
    expect(unwrap<{ onboardingStage: string }>((await api().get('/api/v1/auth/me').expect(200)).body).onboardingStage).toBe('SECURITY');

    const start = unwrap<{ challengeToken: string; manualCode: string }>(
      (await api().post('/api/v1/auth/mfa/settings/enroll/start').expect(201)).body,
    );
    const code = generateSync({ secret: start.manualCode.replace(/\s/g, '') });
    const verified = unwrap<{ backupCodes: string[] }>(
      (await api().post('/api/v1/auth/mfa/settings/enroll/verify').send({ token: start.challengeToken, code }).expect(201)).body,
    );
    expect(verified.backupCodes.length).toBeGreaterThan(0);

    // The guard reads the stage from the database on every request: the same token now works.
    await api().get('/api/v1/products').expect(200);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(after).toEqual(expect.objectContaining({ onboardingStage: OnboardingStage.DONE, securityReturnStage: null, mfaEnabled: true }));

    // Owners cannot turn it off again.
    const disable = await api().post('/api/v1/auth/mfa/settings/disable').send({ code: generateSync({ secret: start.manualCode.replace(/\s/g, '') }) });
    expect(disable.status).toBe(403);
  });

  it('refuses mobile sign-in for an owner who still has to set up MFA, with a message', async () => {
    if (!E2E_DB_ENABLED) return;
    const { email } = await createTenant();
    const res = await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').send({ email, password: PASSWORD }).expect(403);
    expect(res.body.error).toEqual(expect.objectContaining({ code: 'ONBOARDING_INCOMPLETE', message: expect.stringContaining('web app') }));
  });

  it('leaves staff without MFA alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const { email } = await createTenant(RoleName.INVENTORY_MANAGER);
    const session = await signIn(email);
    expect(session.user.onboardingStage).toBe(OnboardingStage.DONE);
    await authed(app, session.accessToken).get('/api/v1/auth/me').expect(200);
  });

  it('does not apply the requirement when MFA_REQUIRED_ROLES is empty', async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    const { email } = await createTenant();
    const session = await signIn(email);
    expect(session.user.onboardingStage).toBe(OnboardingStage.DONE);
    await authed(app, session.accessToken).get('/api/v1/products').expect(200);
  });
});
