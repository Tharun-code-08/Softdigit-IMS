import type { INestApplication } from '@nestjs/common';
import { SubscriptionPlan } from '@prisma/client';
import { randomUUID } from 'crypto';
import request = require('supertest');
import { signSupplierPortalToken } from '../src/common/crypto/portal-token';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const DAY = 24 * 60 * 60 * 1000;
const PLANS = [SubscriptionPlan.TRIAL, SubscriptionPlan.PRO, SubscriptionPlan.PLUS];

/** Every plan includes every feature: PlanFeatureGuard refuses nothing because of the plan. */
describe('PlanFeatureGuard (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(60_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  /** Moves a company to `plan` (a running trial for TRIAL) and drops the cached plan. */
  const setPlan = async (companyId: string, plan: SubscriptionPlan) => {
    await app.get(PrismaService).company.update({
      where: { id: companyId },
      data: plan === SubscriptionPlan.TRIAL ? { subscriptionPlan: plan, trialStartsAt: new Date(), trialEndsAt: new Date(Date.now() + 7 * DAY) } : { subscriptionPlan: plan },
    });
    app.get(SubscriptionService).clearWriteBlockCache(companyId);
  };

  const createPo = async (ctx: WorkflowContext) => {
    const res = await authed(app, ctx.token)
      .post('/api/v1/purchase-orders')
      .send({
        poDate: todayDateString(),
        shopId: ctx.shopId,
        supplier: 'Plan Gate Supplier',
        items: [{ productId: ctx.productId, orderQty: 1, rate: 5 }],
      });
    expect(res.status).toBe(201);
    return unwrap<{ id: string }>(res.body).id;
  };

  it('creates, changes and confirms purchase orders on every plan, a running trial included', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const plan of PLANS) {
      const t = await seedWorkflowMasterData(app);
      await setPlan(t.companyId, plan);
      const po = await createPo(t);
      const api = authed(app, t.token);
      await api.patch(`/api/v1/purchase-orders/${po}`).send({ remarks: `on ${plan}` }).expect(200);
      await api.post(`/api/v1/purchase-orders/${po}/confirm`).expect(201);
    }
  });

  it('allows integrations on every plan with no plan limit on connections (#240)', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    const connect = (name: string) => api.put(`/api/v1/integrations/connections/${name}`).send({ baseUrl: `https://${name}.example.com` });

    await setPlan(t.companyId, SubscriptionPlan.TRIAL);
    for (const name of ['erp', 'crm', 'shop']) await connect(name).expect(200);
    await api.put('/api/v1/integrations/secrets/erp-token').send({ value: 'stored-on-trial' }).expect(200);

    await setPlan(t.companyId, SubscriptionPlan.PRO);
    await connect('books').expect(200);
    await api.patch('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com/v3' }).expect(200);

    const names = unwrap<{ name: string }[]>((await api.get('/api/v1/integrations/connections').expect(200)).body).map((c) => c.name);
    expect(names).toEqual(['books', 'crm', 'erp', 'shop']);
  });

  it('opens audit logs and the supplier portal on every plan (#240)', async () => {
    if (!E2E_DB_ENABLED) return;
    const previousSecret = process.env.SUPPLIER_PORTAL_SECRET;
    process.env.SUPPLIER_PORTAL_SECRET = 'e2e-supplier-portal-secret';
    try {
      const t = await seedWorkflowMasterData(app);
      const api = authed(app, t.token);
      const supplier = unwrap<{ id: string }>(
        (
          await api
            .post('/api/v1/suppliers')
            .send({ supplierCode: `PF-${Date.now()}`.slice(0, 30), supplierName: 'Portal Supplier', email: `portal-${Date.now()}@e2e.local` })
            .expect(201)
        ).body,
      );
      // A link to an RFQ that does not exist: past the plan check, the portal answers 404.
      const token = signSupplierPortalToken({ supplierId: supplier.id, rfqId: randomUUID(), expiresAt: Date.now() + DAY });
      const portal = () => request(app.getHttpServer()).get('/api/v1/supplier-portal/session').query({ token });

      for (const plan of PLANS) {
        await setPlan(t.companyId, plan);
        await api.get('/api/v1/audit').query({ page: 1, limit: 5 }).expect(200);
        await api.get('/api/v1/audit/export/csv').expect(200);
        expect((await portal()).status).toBe(404);
      }
    } finally {
      if (previousSecret === undefined) delete process.env.SUPPLIER_PORTAL_SECRET;
      else process.env.SUPPLIER_PORTAL_SECRET = previousSecret;
    }
  });
});
