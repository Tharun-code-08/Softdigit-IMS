import type { INestApplication } from '@nestjs/common';
import { BillingCycle, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { createHmac, randomUUID } from 'crypto';
import request from 'supertest';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { SubscriptionService } from '../../src/modules/billing/subscription.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from '../helpers/e2e-http';
import { seedWorkflowMasterData } from '../helpers/workflow-fixture';

// A test-only webhook secret, so signed Razorpay events can be replayed here.
const WEBHOOK_SECRET = 'ret13-e2e-webhook-secret';
const DAY = 24 * 60 * 60 * 1000;

/**
 * RET-13 (#217): the commercial lifecycle. Trial, trial expiry (read-only, data
 * kept), upgrade by a signed payment webhook delivered more than once, a failed
 * renewal counted once per attempt, the grace period, suspension, cancellation
 * at period end, and a downgrade that keeps data over the new plan's limits.
 * Restrictions are enforced by the API, and expiry never deletes anything.
 */
describe('RET-13 subscription lifecycle (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let subscriptions: SubscriptionService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    subscriptions = app.get(SubscriptionService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('enforces trial, grace, suspension and plan limits, and never loses data', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const tag = uniqueCode('R13');
    let n = 0;
    const createProduct = () =>
      api.post('/api/v1/products').send({
        productCode: `SUB-${tag}-${++n}`.slice(0, 40),
        description: `Lifecycle item ${n}`,
        uom: 'PCS',
        category: 'e2e',
        purchasePrice: 1,
        sellingPrice: 2,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      });
    const setCompany = async (data: Parameters<PrismaService['company']['update']>[0]['data']) => {
      await asSystem(() => prisma.company.update({ where: { id: ctx.companyId }, data }));
      subscriptions.clearWriteBlockCache(ctx.companyId);
    };
    const company = () => asSystem(() => prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } }));
    const productCount = () => asSystem(() => prisma.product.count({ where: { companyId: ctx.companyId } }));
    /** Reads keep working whatever the subscription state. */
    const expectReadable = async () => {
      await api.get('/api/v1/products').expect(200);
      await api.get(`/api/v1/shops/${ctx.shopId}`).expect(200);
      await api.get('/api/v1/billing/subscription').expect(200);
    };
    const expectWritable = async () => expect((await createProduct()).status).toBe(201);
    const expectReadOnly = async (message: RegExp) => {
      const before = await productCount();
      const res = await createProduct();
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toMatch(message);
      expect(await productCount()).toBe(before);
      await expectReadable();
    };
    const webhook = (event: string, entity: Record<string, unknown>) => {
      const body = JSON.stringify({ event, payload: { payment: { entity } } });
      return request(app.getHttpServer())
        .post('/api/v1/billing/webhooks/razorpay')
        .set('content-type', 'application/json')
        .set('x-razorpay-signature', createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex'))
        .send(body);
    };
    const order = async (plan: SubscriptionPlan, billingCycle: BillingCycle, amountPaise: number) => {
      const razorpayOrderId = `order_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
      await asSystem(() =>
        prisma.subscriptionPayment.create({ data: { companyId: ctx.companyId, plan, billingCycle, amountPaise, razorpayOrderId, status: 'created' } }),
      );
      return razorpayOrderId;
    };
    const paymentRow = (razorpayOrderId: string) => asSystem(() => prisma.subscriptionPayment.findUniqueOrThrow({ where: { razorpayOrderId } }));

    // ── Trial: writable while it runs ───────────────────────────────────────
    await setCompany({ subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: null, trialStartsAt: new Date(Date.now() - 2 * DAY), trialEndsAt: new Date(Date.now() + 5 * DAY), subscriptionEndsAt: null });
    await expectWritable();
    // The trial has Starter's features (purchase orders, contracts), but not the Growth-only ones (advanced accounting).
    const po = await api.post('/api/v1/purchase-orders').send({ poDate: new Date().toISOString().slice(0, 10), shopId: ctx.shopId, supplier: 'Trial Supplier', items: [{ productId: ctx.productId, orderQty: 1, rate: 1 }] });
    expect(po.status).toBe(201);
    expect((await api.post('/api/v1/contracts').send({})).status).toBe(400);
    const budgets = await api.post('/api/v1/accounting/budgets').send({});
    expect(budgets.status).toBe(403);
    expect(budgets.body.error.code).toBe('PLAN_FEATURE_REQUIRED');

    // ── Trial ended: read-only, nothing deleted ─────────────────────────────
    const dataBefore = await productCount();
    await setCompany({ trialEndsAt: new Date(Date.now() - DAY) });
    await expectReadOnly(/trial has ended/i);
    expect(await productCount()).toBe(dataBefore);
    // Read-only keeps the way out open: manual backups and report downloads are still offered.
    const ended = unwrap<{ features: { backups: boolean; reportExport: boolean; contracts: boolean } }>((await api.get('/api/v1/billing/subscription').expect(200)).body);
    expect(ended.features).toMatchObject({ backups: true, reportExport: true, contracts: false });

    // ── Upgrade: a signed payment.captured webhook, delivered three times ───
    const upgrade = await order(SubscriptionPlan.PRO, BillingCycle.MONTHLY, 39900);
    const captured = { id: `pay_${tag}`.slice(0, 18), order_id: upgrade };
    const deliveries = await Promise.all([1, 2, 3].map(() => webhook('payment.captured', captured)));
    expect(deliveries.map((r) => r.status)).toEqual([200, 200, 200]);
    // An unsigned or wrongly signed event changes nothing.
    const forged = await request(app.getHttpServer()).post('/api/v1/billing/webhooks/razorpay').set('x-razorpay-signature', 'bad').send({ event: 'payment.captured' });
    expect(forged.status).toBe(401);
    const afterUpgrade = await company();
    expect([afterUpgrade.subscriptionPlan, afterUpgrade.subscriptionStatus, afterUpgrade.trialEndsAt]).toEqual([SubscriptionPlan.PRO, SubscriptionStatus.ACTIVE, null]);
    const ends = afterUpgrade.subscriptionEndsAt!.getTime();
    expect(ends).toBeGreaterThan(Date.now() + 27 * DAY);
    expect(ends).toBeLessThan(Date.now() + 32 * DAY);
    expect((await paymentRow(upgrade)).consumedAt).not.toBeNull();
    // One invoice for the payment however often the event arrived (issued asynchronously).
    let invoices = 0;
    for (let i = 0; i < 40 && invoices === 0; i += 1) {
      invoices = await asSystem(() => prisma.subscriptionInvoice.count({ where: { companyId: ctx.companyId } }));
      if (invoices === 0) await new Promise((r) => setTimeout(r, 250));
    }
    expect(invoices).toBe(1);
    expect((await paymentRow(upgrade)).invoiceId).not.toBeNull();
    // A replay after the fact changes nothing either.
    await webhook('payment.captured', captured).expect(200);
    expect((await company()).subscriptionEndsAt!.getTime()).toBe(ends);
    await expectWritable();
    expect(await productCount()).toBe(dataBefore + 1);

    // ── A failed renewal: each attempt counted once, paid time not cut off ──
    const renewal = await order(SubscriptionPlan.PRO, BillingCycle.MONTHLY, 39900);
    const failed = { id: `pay_f_${tag}`.slice(0, 18), order_id: renewal, error_description: 'Card declined' };
    await Promise.all([webhook('payment.failed', failed), webhook('payment.failed', failed)]);
    await webhook('payment.failed', failed).expect(200);
    expect([(await paymentRow(renewal)).status, (await paymentRow(renewal)).renewalAttempt]).toEqual(['failed', 1]);
    expect((await company()).subscriptionStatus).toBe(SubscriptionStatus.ACTIVE);
    await expectWritable();

    // ── Grace period: the plan ended yesterday (grace is 3 days) ────────────
    await setCompany({ subscriptionEndsAt: new Date(Date.now() - DAY) });
    await expectWritable();
    // Beyond grace: read-only until renewed, data kept.
    await setCompany({ subscriptionEndsAt: new Date(Date.now() - 4 * DAY) });
    await expectReadOnly(/expired/i);
    // Renewing restores writes; a lapsed plan's new period starts now.
    await setCompany({ subscriptionEndsAt: new Date(Date.now() + 30 * DAY) });
    await expectWritable();

    // ── Suspension: read-only even with paid time left ──────────────────────
    await setCompany({ subscriptionStatus: SubscriptionStatus.SUSPENDED });
    await expectReadOnly(/expired|suspended/i);
    await setCompany({ subscriptionStatus: SubscriptionStatus.EXPIRED });
    await expectReadOnly(/expired/i);

    // ── Cancellation takes effect at the end of the paid period ─────────────
    await setCompany({ subscriptionStatus: SubscriptionStatus.CANCELLED, subscriptionEndsAt: new Date(Date.now() + 10 * DAY) });
    await expectWritable();
    await setCompany({ subscriptionEndsAt: new Date(Date.now() - 4 * DAY) });
    await expectReadOnly(/expired/i);

    // ── Downgrade PLUS → PRO keeps data above PRO's limits ──────────────────
    await setCompany({ subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 300 * DAY) });
    const shopsBefore = await asSystem(() => prisma.shop.count({ where: { companyId: ctx.companyId } }));
    for (let i = shopsBefore; i < 4; i += 1) {
      await api
        .post('/api/v1/shops')
        .send({ shopNumber: `S${i}-${tag}`.slice(0, 20), shopName: `Store ${i} ${tag}`, address: 'Street', contactPerson: 'Lead', mobile: '+919000000013', email: `s${i}-${tag.toLowerCase()}@e2e.local` })
        .expect(201);
    }
    // Paying for a lower plan is refused while on a higher one.
    await expect(
      subscriptions.activatePaidPlan({ companyId: ctx.companyId, plan: SubscriptionPlan.PRO, billingCycle: BillingCycle.MONTHLY, paymentId: 'pay_x', orderId: await order(SubscriptionPlan.PRO, BillingCycle.MONTHLY, 39900), amountPaise: 39900 }),
    ).rejects.toThrow(/Downgrades are not allowed/);
    // The plan is lowered at renewal: every store stays readable, a new one is refused (Starter allows 3).
    await setCompany({ subscriptionPlan: SubscriptionPlan.PRO, billingCycle: BillingCycle.MONTHLY });
    const shops = unwrap<unknown[]>((await api.get('/api/v1/shops').expect(200)).body);
    expect(shops.length).toBeGreaterThanOrEqual(4);
    const fifth = await api.post('/api/v1/shops').send({ shopNumber: `S5-${tag}`.slice(0, 20), shopName: `Store 5 ${tag}`, address: 'Street', contactPerson: 'Lead', mobile: '+919000000013', email: `s5-${tag.toLowerCase()}@e2e.local` });
    expect(fifth.status).toBe(403);
    expect(await asSystem(() => prisma.shop.count({ where: { companyId: ctx.companyId } }))).toBe(Math.max(shopsBefore, 4));

    // ── Expiry is not deletion ──────────────────────────────────────────────
    await setCompany({ subscriptionStatus: SubscriptionStatus.EXPIRED });
    expect(await productCount()).toBe(dataBefore + 5);
    expect(await company()).toMatchObject({ id: ctx.companyId });
    await expectReadable();
  });
});
