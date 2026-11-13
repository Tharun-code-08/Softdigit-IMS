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

/** Writes to a plan-gated module need a plan that includes it; reads stay open after a downgrade (#240). */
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

  it('a company downgraded to TRIAL keeps reading its purchase orders but cannot change them', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const poA = await createPo(a);
    const poB = await createPo(b);

    // Downgrade A to an active trial (not expired, so the read-only guard stays out of the way).
    await app.get(PrismaService).company.update({
      where: { id: a.companyId },
      data: {
        subscriptionPlan: SubscriptionPlan.TRIAL,
        trialStartsAt: new Date(),
        trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    app.get(SubscriptionService).clearWriteBlockCache(a.companyId);

    const apiA = authed(app, a.token);
    await apiA.get(`/api/v1/purchase-orders/${poA}`).expect(200);
    await apiA.get('/api/v1/purchase-orders').query({ shop_id: a.shopId }).expect(200);

    const refused = await apiA.post(`/api/v1/purchase-orders/${poA}/confirm`);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain('PLAN_FEATURE_REQUIRED');
    await apiA.patch(`/api/v1/purchase-orders/${poA}`).send({ remarks: 'x' }).expect(403);

    // Modules without a plan gate are unaffected.
    await apiA
      .post('/api/v1/suppliers')
      .send({ supplierCode: `PG-${Date.now()}`.slice(0, 30), supplierName: 'Still allowed' })
      .expect(201);

    // The other company keeps its plan.
    await authed(app, b.token).post(`/api/v1/purchase-orders/${poB}/confirm`).expect(201);
  });

  it('integrations need a paid plan, Pro has two connections and Plus is not limited by plan (#240)', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    const connect = (name: string) => api.put(`/api/v1/integrations/connections/${name}`).send({ baseUrl: `https://${name}.example.com` });

    await setPlan(t.companyId, SubscriptionPlan.TRIAL);
    const refused = await connect('erp');
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'PLAN_FEATURE_REQUIRED',
      message: 'Integrations requires a paid plan. Upgrade from Settings → Upgrade.',
      details: { feature: 'integrations' },
    });
    // Every integration write is gated, the vault and syncs included; reads are not.
    await api.put('/api/v1/integrations/secrets/erp-token').send({ value: 'not-stored' }).expect(403);
    await api.put('/api/v1/integrations/syncs/invoices').send({ connection: 'erp', intervalMinutes: 15 }).expect(403);
    await api.get('/api/v1/integrations/connections').expect(200);
    await api.get('/api/v1/integrations/secrets').expect(200);

    await setPlan(t.companyId, SubscriptionPlan.PRO);
    await connect('erp').expect(200);
    await connect('crm').expect(200);
    const third = await connect('shop');
    expect(third.status).toBe(403);
    expect(third.body.error).toMatchObject({ code: 'PLAN_LIMIT_REACHED', details: { limit: 2, plan: SubscriptionPlan.PRO } });

    await setPlan(t.companyId, SubscriptionPlan.PLUS);
    await connect('shop').expect(200);

    // After a downgrade the connections stay readable, and changing them needs a plan with integrations again.
    await setPlan(t.companyId, SubscriptionPlan.TRIAL);
    const names = unwrap<{ name: string }[]>((await api.get('/api/v1/integrations/connections').expect(200)).body).map((c) => c.name);
    expect(names).toEqual(['crm', 'erp', 'shop']);
    await api.patch('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com/v3' }).expect(403);
  });

  it('audit logs and the supplier portal are Plus features (#240)', async () => {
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
      // A link to an RFQ that does not exist: the plan is checked first, so the answer tells the two apart.
      const token = signSupplierPortalToken({ supplierId: supplier.id, rfqId: randomUUID(), expiresAt: Date.now() + DAY });
      const portal = () => request(app.getHttpServer()).get('/api/v1/supplier-portal/session').query({ token });

      // Plus: both work.
      await api.get('/api/v1/audit').query({ page: 1, limit: 5 }).expect(200);
      expect((await portal()).status).toBe(404);

      // Pro: refused, saying Plus is needed; the rest of Pro is unchanged.
      await setPlan(t.companyId, SubscriptionPlan.PRO);
      const audit = await api.get('/api/v1/audit').query({ page: 1, limit: 5 });
      expect(audit.status).toBe(403);
      expect(audit.body.error).toMatchObject({
        code: 'PLAN_FEATURE_REQUIRED',
        message: 'Audit logging requires the Plus plan. Upgrade from Settings → Upgrade.',
        details: { feature: 'audit_rbac' },
      });
      await api.get('/api/v1/audit/export/csv').expect(403);
      const refused = await portal();
      expect(refused.status).toBe(403);
      expect(refused.body.error.message).toBe('This feature requires the Plus plan. Upgrade from Settings → Upgrade.');
      await createPo(t);
    } finally {
      if (previousSecret === undefined) delete process.env.SUPPLIER_PORTAL_SECRET;
      else process.env.SUPPLIER_PORTAL_SECRET = previousSecret;
    }
  });
});
