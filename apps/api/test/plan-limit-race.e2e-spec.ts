import type { INestApplication } from '@nestjs/common';
import { RoleName, SubscriptionPlan } from '@prisma/client';
import { PLAN_LIMITS } from '../src/common/plans/plan-config';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * Every plan is unlimited, so concurrent creates on the smallest plan (a running trial)
 * all succeed: none is refused by a plan limit, and none is lost or duplicated.
 */
describe('No plan limits under concurrent creates (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(90_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const trialCompany = async () => {
    const ctx = await seedWorkflowMasterData(app);
    await TenantContext.runWithSystemAccess(() =>
      prisma.company.update({
        where: { id: ctx.companyId },
        data: { subscriptionPlan: SubscriptionPlan.TRIAL, trialStartsAt: new Date(), trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
      }),
    );
    return ctx;
  };

  it('has no warehouse, user, SKU or integration limit on any plan', () => {
    for (const plan of [SubscriptionPlan.TRIAL, SubscriptionPlan.PRO, SubscriptionPlan.PLUS]) {
      expect(PLAN_LIMITS[plan]).toEqual({ maxUsers: null, maxWarehouses: null, maxSkus: null, maxIntegrations: null });
    }
  });

  it('accepts every shop created at once on a trial', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await trialCompany();
    const count = 6;
    const tag = Date.now().toString(36).toUpperCase();
    const responses = await Promise.all(
      Array.from({ length: count }, (_, i) =>
        authed(app, ctx.token)
          .post('/api/v1/shops')
          .send({
            shopNumber: `R${tag}${i}`.slice(0, 20),
            shopName: `Race ${tag} ${i}`,
            address: 'n/a',
            contactPerson: 'n/a',
            mobile: '9000000000',
            email: `race-${tag}-${i}@e2e.local`.toLowerCase(),
          }),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual(Array(count).fill(201));
    const shops = await TenantContext.runWithSystemAccess(() => prisma.shop.count({ where: { companyId: ctx.companyId } }));
    expect(shops).toBe(count + 1); // the fixture already has one shop
  });

  it('accepts every user created at once on a trial', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await trialCompany();
    const role = await TenantContext.runWithSystemAccess(() =>
      prisma.role.findFirstOrThrow({ where: { name: RoleName.EMPLOYEE } }),
    );
    const existing = await TenantContext.runWithSystemAccess(() =>
      prisma.user.count({ where: { shop: { companyId: ctx.companyId }, deletedAt: null } }),
    );
    const count = 5;
    const tag = Date.now().toString(36);
    const responses = await Promise.all(
      Array.from({ length: count }, (_, i) =>
        authed(app, ctx.token)
          .post('/api/v1/users')
          .send({ name: `Race ${i}`, email: `race-${tag}-${i}@e2e.local`, password: 'Race@12345678', roleId: role.id, shopId: ctx.shopId }),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual(Array(count).fill(201));
    const users = await TenantContext.runWithSystemAccess(() =>
      prisma.user.count({ where: { shop: { companyId: ctx.companyId }, deletedAt: null } }),
    );
    expect(users).toBe(existing + count);
  });
});
