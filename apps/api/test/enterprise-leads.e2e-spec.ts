import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { countActiveSkus } from '../src/common/plans/plan-override';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { purgeExpiredLeads } from '../src/modules/platform-leads/lead-retention';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const DAY = 864e5;

/** Enterprise limits and price, bank-transfer payments, and the Talk-to-us leads path. */
describe('Enterprise overrides, offline payments and sales leads (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const reason = 'Agreed on the call, ticket 5120';

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const admin = async () => authed(app, (await login(app)).accessToken);
  const company = (id: string) => asSystem(() => prisma.company.findUniqueOrThrow({ where: { id } }));
  const setCompany = async (id: string, data: Parameters<PrismaService['company']['update']>[0]['data']) => {
    await asSystem(() => prisma.company.update({ where: { id }, data }));
    app.get(SubscriptionService).clearWriteBlockCache(id);
  };
  const trail = (companyId: string | null, platformAction: string) =>
    asSystem(() => prisma.platformAuditLog.findMany({ where: { ...(companyId ? { companyId } : {}), platformAction } }));
  const lead = (over: Record<string, unknown> = {}) => ({
    name: 'Asha Rao',
    businessName: `Rao Traders ${randomUUID().slice(0, 6)}`,
    phone: '+91 98765 43210',
    email: `asha-${randomUUID().slice(0, 8)}@example.com`,
    source: 'enterprise_card',
    ...over,
  });

  it('refuses every Enterprise, bank-transfer and leads route to a tenant user', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const id = ctx.companyId;
    const body = { reason, requestId: randomUUID() };
    const calls = [
      owner.get(`/api/v1/platform/tenants/${id}/plan-override`),
      owner.put(`/api/v1/platform/tenants/${id}/plan-override`).send({ ...body, maxUsers: 9 }),
      owner.delete(`/api/v1/platform/tenants/${id}/plan-override`).send(body),
      owner.post(`/api/v1/platform/tenants/${id}/billing/offline-payment`).send({ ...body, plan: 'PLUS', billingCycle: 'YEARLY', netPaise: 100, reference: 'UTR000', receivedOn: '2027-01-02' }),
      owner.get('/api/v1/platform/leads'),
      owner.get(`/api/v1/platform/leads/${randomUUID()}`),
      owner.patch(`/api/v1/platform/leads/${randomUUID()}`).send({ ...body, status: 'won' }),
      owner.post(`/api/v1/platform/leads/${randomUUID()}/notes`).send({ body: 'x' }),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(403);
    expect(await asSystem(() => prisma.companyPlanOverride.count({ where: { companyId: id } }))).toBe(0);
  });

  it('applies an Enterprise record to the Growth plan only, once, audited, and removes it again', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const subscriptions = app.get(SubscriptionService);
    const id = ctx.companyId;
    await setCompany(id, { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, subscriptionEndsAt: new Date(Date.now() + 90 * DAY) });
    // The owner is the one user; Growth allows more.
    await expect(subscriptions.assertUserLimit(id)).resolves.toBeUndefined();

    const put = (extra: Record<string, unknown> = {}) =>
      api.put(`/api/v1/platform/tenants/${id}/plan-override`).send({ reason, requestId: randomUUID(), label: 'Enterprise', maxUsers: 1, maxShops: 40, maxSkus: 200_000, agreedYearlyPaise: 15_000_000, ...extra });
    const first = await put();
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ changed: true, effective: true, limits: { maxUsers: 1, maxWarehouses: 40, maxSkus: 200_000 } });
    // One user already: the new cap of 1 refuses another, and the snapshot shows the customer's numbers.
    await expect(subscriptions.assertUserLimit(id)).rejects.toThrow(/only 1 user/);
    const snapshot = await subscriptions.toSnapshot(await company(id), await asSystem(() => prisma.companyPlanOverride.findUnique({ where: { companyId: id } })));
    expect(snapshot.limits).toMatchObject({ maxUsers: 1, maxWarehouses: 40, maxSkus: 200_000 });

    // The same values again change nothing and add nothing to the audit trail.
    const again = await put();
    expect(again.body.data.changed).toBe(false);
    expect(await trail(id, 'platform_plan_override_set')).toHaveLength(1);

    // On another plan the override is ignored (and says so).
    await setCompany(id, { subscriptionPlan: SubscriptionPlan.PRO });
    const onPro = await api.get(`/api/v1/platform/tenants/${id}/plan-override`);
    expect(onPro.body.data).toMatchObject({ effective: false, limits: { maxUsers: 3 } });
    await setCompany(id, { subscriptionPlan: SubscriptionPlan.PLUS });

    // Out-of-range numbers are refused; a reason is required.
    expect((await put({ maxUsers: 0 })).status).toBe(400);
    expect((await put({ agreedYearlyPaise: 5 })).status).toBe(400);
    expect((await put({ reason: '' })).status).toBe(400);

    const cleared = await api.delete(`/api/v1/platform/tenants/${id}/plan-override`).send({ reason, requestId: randomUUID() });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data).toMatchObject({ changed: true, override: null, limits: { maxUsers: 5 } });
    await expect(subscriptions.assertUserLimit(id)).resolves.toBeUndefined();
    expect(await trail(id, 'platform_plan_override_clear')).toHaveLength(1);
  });

  it('counts each product once, however many shops stock it', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await asSystem(async () => {
      const before = await countActiveSkus(prisma, ctx.companyId);
      const second = await prisma.shop.create({
        data: { shopNumber: `PL2-${randomUUID().slice(0, 6)}`, shopName: 'Second shop', address: '3 Road', contactPerson: 'Ops', mobile: '+94771234568', email: `s2-${randomUUID().slice(0, 6)}@e2e.local`, companyId: ctx.companyId, isActive: true },
      });
      await prisma.productPlant.create({ data: { productId: ctx.productId, shopId: second.id } });
      expect(await countActiveSkus(prisma, ctx.companyId)).toBe(before);
    });
  });

  it('records a bank transfer once: GST invoice breakdown, plan active, replay changes nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const id = ctx.companyId;
    await setCompany(id, { subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.EXPIRED, trialEndsAt: new Date(Date.now() - DAY), subscriptionEndsAt: null, billingCycle: null });
    const requestId = randomUUID();
    const send = () =>
      api.post(`/api/v1/platform/tenants/${id}/billing/offline-payment`).send({
        reason, requestId, plan: 'PLUS', billingCycle: 'YEARLY', netPaise: 15_000_000, gstPercent: 18, reference: 'UTR123456789', receivedOn: '2027-01-05',
        billingDetails: { legalName: 'Rao Traders Pvt Ltd', gstin: '29ABCDE1234F1ZW', stateCode: '29', address: '4 MG Road, Bengaluru' },
      });
    const first = await send();
    if (first.status !== 200) throw new Error(`offline payment ${first.status}: ${JSON.stringify(first.body)}`);
    expect(first.body.data.replayed).toBe(false);

    const payment = await asSystem(() => prisma.subscriptionPayment.findUniqueOrThrow({ where: { razorpayOrderId: `offline_${requestId}` } }));
    expect(payment).toMatchObject({ method: 'offline', status: 'paid', netPaise: 15_000_000, taxPaise: 2_700_000, amountPaise: 17_700_000, gstPercent: 18, changeMode: 'now' });
    expect(payment.consumedAt).not.toBeNull();
    expect(payment.periodEndsAt!.getTime() - payment.periodStartsAt!.getTime()).toBeGreaterThan(364 * DAY);
    expect((payment.statusHistory as { status: string; source: string }[]).map((h) => h.status)).toEqual(['created', 'paid']);
    expect(JSON.stringify(payment.statusHistory)).toContain('UTR123456789');
    const after = await company(id);
    expect(after).toMatchObject({ subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE });
    expect(after.subscriptionEndsAt!.getTime()).toBeGreaterThan(Date.now() + 364 * DAY);

    const second = await send();
    expect(second.status).toBe(200);
    expect(second.body.data.replayed).toBe(true);
    expect(await asSystem(() => prisma.subscriptionPayment.count({ where: { companyId: id } }))).toBe(1);
    expect(await trail(id, 'platform_offline_payment_record')).toHaveLength(1);

    // Too small, a trial plan or a bad GSTIN are refused and record nothing.
    const bad = (extra: Record<string, unknown>) => api.post(`/api/v1/platform/tenants/${id}/billing/offline-payment`).send({ reason, requestId: randomUUID(), plan: 'PLUS', billingCycle: 'YEARLY', netPaise: 15_000_000, reference: 'UTR987654321', receivedOn: '2027-01-06', ...extra });
    expect((await bad({ netPaise: 50 })).status).toBe(400);
    expect((await bad({ plan: 'TRIAL' })).status).toBe(400);
    expect(await asSystem(() => prisma.subscriptionPayment.count({ where: { companyId: id } }))).toBe(1);
  });

  it('takes a lead from the public form once, ignores bots and bad input, and shows it only to admins', async () => {
    if (!E2E_DB_ENABLED) return;
    const http = () => request(app.getHttpServer());
    const body = lead({ city: 'Pune', businessType: 'retail', shops: 3, users: 8, currentSoftware: 'Tally', message: 'Need 3 shops on one stock', preferredCall: 'evening', source: 'demo_button' });
    const sent = await http().post('/api/v1/public/leads').send(body);
    expect(sent.status).toBe(200);
    const row = await asSystem(() => prisma.salesLead.findFirstOrThrow({ where: { email: (body.email as string).toLowerCase() } }));
    expect(row).toMatchObject({ status: 'new', source: 'demo_button', city: 'Pune', shops: 3, users: 8 });

    // A repeat within minutes (double click, retry) is accepted and stored once.
    expect((await http().post('/api/v1/public/leads').send(body)).status).toBe(200);
    expect(await asSystem(() => prisma.salesLead.count({ where: { email: (body.email as string).toLowerCase(), source: 'demo_button' } }))).toBe(1);

    // The trap field: answered the same, nothing stored.
    const bot = lead({ website: 'http://spam.example' });
    expect((await http().post('/api/v1/public/leads').send(bot)).status).toBe(200);
    expect(await asSystem(() => prisma.salesLead.count({ where: { email: (bot.email as string).toLowerCase() } }))).toBe(0);

    // Bad input is refused.
    for (const wrong of [{ phone: 'call me' }, { email: 'not-an-email' }, { source: 'elsewhere' }, { name: '' }, { shops: -1 }]) {
      expect((await http().post('/api/v1/public/leads').send(lead(wrong))).status).toBe(400);
    }

    // Platform admins see it, change it with a reason, and every change is audited.
    const api = await admin();
    const list = await api.get('/api/v1/platform/leads').query({ q: row.businessName });
    expect(list.status).toBe(200);
    expect(list.body.data.items.map((l: { id: string }) => l.id)).toContain(row.id);
    expect(list.body.data.counts.new).toBeGreaterThanOrEqual(1);
    const patch = (extra: Record<string, unknown>) => api.patch(`/api/v1/platform/leads/${row.id}`).send({ reason, requestId: randomUUID(), ...extra });
    expect((await patch({ status: 'contacted', ownerEmail: 'sales@softdigitconsulting.com', followUpOn: '2027-01-12' })).status).toBe(200);
    expect((await patch({ status: 'contacted' })).body.data.changed).toBe(false);
    expect((await patch({ status: 'invented' })).status).toBe(400);
    const note = await api.post(`/api/v1/platform/leads/${row.id}/notes`).send({ body: 'Called, demo on Friday' });
    expect(note.status).toBe(201);
    const one = await api.get(`/api/v1/platform/leads/${row.id}`);
    expect(one.body.data).toMatchObject({ status: 'contacted', ownerEmail: 'sales@softdigitconsulting.com' });
    expect(one.body.data.notes).toHaveLength(1);
    expect((await trail(null, 'platform_sales_lead_update')).filter((t) => t.entityId === row.id)).toHaveLength(1);
  });

  it('deletes leads that were not won after 24 months, and keeps the won ones', async () => {
    if (!E2E_DB_ENABLED) return;
    const old = new Date(Date.now() - 25 * 30 * DAY);
    const make = (status: string) =>
      asSystem(() => prisma.salesLead.create({ data: { name: 'Old', businessName: `Old ${status} ${randomUUID().slice(0, 5)}`, phone: '+919876543210', email: `old-${randomUUID().slice(0, 6)}@example.com`, source: 'contact_page', status, createdAt: old } }));
    const [lost, won] = [await make('lost'), await make('won')];
    const recent = await asSystem(() => prisma.salesLead.create({ data: { name: 'New', businessName: `Recent ${randomUUID().slice(0, 5)}`, phone: '+919876543210', email: `new-${randomUUID().slice(0, 6)}@example.com`, source: 'contact_page' } }));
    await asSystem(async () => {
      const result = await purgeExpiredLeads(prisma);
      expect(result.deleted).toBeGreaterThanOrEqual(1);
      expect(await prisma.salesLead.findUnique({ where: { id: lost.id } })).toBeNull();
      expect(await prisma.salesLead.findUnique({ where: { id: won.id } })).not.toBeNull();
      expect(await prisma.salesLead.findUnique({ where: { id: recent.id } })).not.toBeNull();
    });
  });
});
