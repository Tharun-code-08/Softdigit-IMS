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

  it('a company downgraded to TRIAL keeps reading its contracts but cannot change them, and keeps purchase orders', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const poA = await createPo(a);

    // Downgrade A to an active trial (not expired, so the read-only guard stays out of the way).
    await setPlan(a.companyId, SubscriptionPlan.TRIAL);

    // Contracts start at Pro: reads stay open, writes are refused before the body is even looked at.
    const apiA = authed(app, a.token);
    await apiA.get('/api/v1/contracts').expect(200);
    const refused = await apiA.post('/api/v1/contracts').send({});
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'PLAN_FEATURE_REQUIRED',
      message: 'Contracts requires a paid plan. Upgrade from Settings → Upgrade.',
      details: { feature: 'contracts', module: 'contracts' },
    });

    // Purchase orders are part of the trial, and so are modules without a plan gate.
    await apiA.get(`/api/v1/purchase-orders/${poA}`).expect(200);
    await apiA.post(`/api/v1/purchase-orders/${poA}/confirm`).expect(201);
    await createPo(a);
    await apiA
      .post('/api/v1/suppliers')
      .send({ supplierCode: `PG-${Date.now()}`.slice(0, 30), supplierName: 'Still allowed' })
      .expect(201);

    // The point of sale and e-way bills start at Pro: reads stay open, writes are refused.
    const till = await apiA.post('/api/v1/pos/sales').send({});
    expect(till.status).toBe(403);
    expect(till.body.error).toMatchObject({
      code: 'PLAN_FEATURE_REQUIRED',
      message: 'The point of sale requires a paid plan. Upgrade from Settings → Upgrade.',
      details: { feature: 'pos', module: 'invoices' },
    });
    const eway = await apiA.post('/api/v1/eway-bills').send({});
    expect(eway.status).toBe(403);
    expect(eway.body.error).toMatchObject({ code: 'PLAN_FEATURE_REQUIRED', details: { feature: 'eway_bills', module: 'eway-bills' } });
    await apiA.get('/api/v1/eway-bills').expect(200);

    // The other company keeps its plan: the same empty requests get as far as validation.
    const apiB = authed(app, b.token);
    expect((await apiB.post('/api/v1/contracts').send({})).status).toBe(400);
    expect((await apiB.post('/api/v1/pos/sales').send({})).status).toBe(400);
    expect((await apiB.post('/api/v1/eway-bills').send({})).status).toBe(400);
  });

  it('integrations need a paid plan; Pro has one connection and Plus three (#240)', async () => {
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
    const second = await connect('crm');
    expect(second.status).toBe(403);
    expect(second.body.error).toMatchObject({ code: 'PLAN_LIMIT_REACHED', details: { limit: 1, plan: SubscriptionPlan.PRO } });

    await setPlan(t.companyId, SubscriptionPlan.PLUS);
    await connect('crm').expect(200);
    await connect('shop').expect(200);
    const fourth = await connect('pos');
    expect(fourth.status).toBe(403);
    expect(fourth.body.error).toMatchObject({ code: 'PLAN_LIMIT_REACHED', details: { limit: 3, plan: SubscriptionPlan.PLUS } });

    // After a downgrade the connections stay readable, and changing them needs a plan with integrations again.
    await setPlan(t.companyId, SubscriptionPlan.TRIAL);
    const names = unwrap<{ name: string }[]>((await api.get('/api/v1/integrations/connections').expect(200)).body).map((c) => c.name);
    expect(names).toEqual(['crm', 'erp', 'shop']);
    await api.patch('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com/v3' }).expect(403);
  });

  it('audit logs are a Plus feature, and the supplier portal starts at Pro (#240)', async () => {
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

      // Pro: audit logs are refused, saying Plus is needed; the portal and the rest of Pro still work.
      await setPlan(t.companyId, SubscriptionPlan.PRO);
      const audit = await api.get('/api/v1/audit').query({ page: 1, limit: 5 });
      expect(audit.status).toBe(403);
      expect(audit.body.error).toMatchObject({
        code: 'PLAN_FEATURE_REQUIRED',
        message: 'Audit logging requires the Plus plan. Upgrade from Settings → Upgrade.',
        details: { feature: 'audit_rbac' },
      });
      await api.get('/api/v1/audit/export/csv').expect(403);
      expect((await portal()).status).toBe(404);
      await createPo(t);

      // Trial: the portal is refused, and any paid plan will do.
      await setPlan(t.companyId, SubscriptionPlan.TRIAL);
      const refused = await portal();
      expect(refused.status).toBe(403);
      expect(refused.body.error.message).toBe('This feature requires a paid plan. Upgrade from Settings → Upgrade.');
    } finally {
      if (previousSecret === undefined) delete process.env.SUPPLIER_PORTAL_SECRET;
      else process.env.SUPPLIER_PORTAL_SECRET = previousSecret;
    }
  });
});
