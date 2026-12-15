import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { LEGACY_PRICING_VERSION } from '../src/common/plans/billing-quote';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';
import { authedWithStepUp } from './helpers/platform-step-up';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const DAY = 864e5;

/** The 2027 plans behind the new-pricing switch: the public catalogue, per-workspace pricing, yearly-only quotes, the renewal discount and the one-time switch-over steps. */
describe('New plans and pricing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const reason = 'Switch-over rehearsal, ticket 6001';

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

  const confirmedAdmin = async () => authedWithStepUp(app, (await login(app)).accessToken);
  const admin = async () => authed(app, (await login(app)).accessToken);
  const setCompany = async (id: string, data: Parameters<PrismaService['company']['update']>[0]['data']) => {
    await asSystem(() => prisma.company.update({ where: { id }, data }));
    app.get(SubscriptionService).clearWriteBlockCache(id);
  };
  const switchOn = (companyId: string, enabled = true) => asSystem(() => app.get(FeatureFlagsService).setEnabled(companyId, 'new-pricing', enabled));

  it('serves both catalogues to anyone, with the legacy one by default', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await request(app.getHttpServer()).get('/api/v1/public/plans');
    expect(res.status).toBe(200);
    const data = res.body.data ?? res.body;
    expect(data.defaultVersion).toBe('legacy');
    expect(data.catalogues['2027']).toMatchObject({ trialDays: 15, billing: ['yearly'] });
    expect(data.catalogues['2027'].plans.map((p: { name: string; yearlyPaise: number | null }) => [p.name, p.yearlyPaise])).toEqual([['Trial', null], ['Starter', 3_000_000], ['Growth', 6_000_000]]);
    expect(data.catalogues.legacy.plans.map((p: { name: string }) => p.name)).toEqual(['Trial', 'Pro', 'Plus']);
  });

  it("tells each workspace which rules, plan name and trial length apply to it", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    await setCompany(ctx.companyId, { subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE, subscriptionEndsAt: new Date(Date.now() + 90 * DAY) });
    const before = (await owner.get('/api/v1/billing/subscription')).body.data;
    expect(before.pricing).toEqual({ version: 'legacy', planName: 'Pro', renewalDiscountPercent: null, trialDays: 7 });
    await switchOn(ctx.companyId);
    const after = (await owner.get('/api/v1/billing/subscription')).body.data;
    expect(after.pricing).toEqual({ version: '2027', planName: 'Starter', renewalDiscountPercent: null, trialDays: 15 });
    expect(after.limits).toMatchObject({ maxUsers: 3, maxWarehouses: 3, maxSkus: 10_000 });
  });

  it('quotes yearly Starter and Growth at the 2027 prices, refuses monthly, and gives half off the first renewal to an old-price payer', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    await setCompany(ctx.companyId, { subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.ACTIVE, subscriptionEndsAt: null });
    const quote = (plan: string, billing = 'yearly') => owner.post('/api/v1/billing/quote').send({ plan, billing });
    // Switch off: today's numbers, monthly allowed.
    expect((await quote('pro', 'monthly')).body.data.totalPaise).toBe(39_900);
    await switchOn(ctx.companyId);
    expect((await quote('pro')).body.data).toMatchObject({ listPaise: 3_000_000, netPaise: 3_000_000, promotion: null });
    expect((await quote('plus')).body.data).toMatchObject({ listPaise: 6_000_000, netPaise: 6_000_000 });
    expect((await quote('pro', 'monthly')).status).toBe(400);

    // Paid before, under the old prices: the first yearly payment under the new ones is half price.
    await asSystem(() =>
      prisma.subscriptionPayment.create({
        data: { companyId: ctx.companyId, plan: 'PRO', billingCycle: 'MONTHLY', amountPaise: 39_900, razorpayOrderId: `order_old_${randomUUID()}`, status: 'paid', pricingVersion: LEGACY_PRICING_VERSION, consumedAt: new Date() },
      }),
    );
    expect((await quote('pro')).body.data).toMatchObject({ listPaise: 3_000_000, discountPaise: 1_500_000, netPaise: 1_500_000, promotion: 'renewal_discount' });
  });

  it('refuses the switch-over to a tenant user, previews by default and changes nothing on a dry run', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const body = { reason, requestId: randomUUID(), steps: ['extend_ending_periods'], noticeOn: new Date(Date.now() + DAY).toISOString().slice(0, 10) };
    expect((await authed(app, ctx.token).post('/api/v1/platform/pricing-switchover').send(body)).status).toBe(403);

    const endsAt = new Date(Date.now() + 5 * DAY);
    await setCompany(ctx.companyId, { subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: 'MONTHLY', subscriptionEndsAt: endsAt });
    const api = await admin();
    const dry = await api.post('/api/v1/platform/pricing-switchover').send(body);
    expect(dry.status).toBe(200);
    expect(dry.body.data.dryRun).toBe(true);
    expect(dry.body.data.steps.extend_ending_periods.matched).toBeGreaterThanOrEqual(1);
    expect(dry.body.data.steps.extend_ending_periods.changed).toBe(0);
    expect((await asSystem(() => prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } }))).subscriptionEndsAt?.getTime()).toBe(endsAt.getTime());
  });

  it('extends paid periods and running trials, cancels old-price checkouts, and does each only once', async () => {
    if (!E2E_DB_ENABLED) return;
    const paid = await seedWorkflowMasterData(app);
    const trial = await seedWorkflowMasterData(app);
    const api = await admin();
    const noticeOn = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
    const effective = new Date(`${noticeOn}T00:00:00.000Z`).getTime() + 30 * DAY;
    await setCompany(paid.companyId, { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: 'MONTHLY', subscriptionEndsAt: new Date(Date.now() + 4 * DAY) });
    const start = new Date(Date.now() - 2 * DAY);
    await setCompany(trial.companyId, { subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.ACTIVE, trialStartsAt: start, trialEndsAt: new Date(start.getTime() + 7 * DAY), subscriptionEndsAt: null });
    const open = await asSystem(() =>
      prisma.subscriptionPayment.create({ data: { companyId: paid.companyId, plan: 'PLUS', billingCycle: 'MONTHLY', amountPaise: 59_900, razorpayOrderId: `order_open_${randomUUID()}`, status: 'created', pricingVersion: LEGACY_PRICING_VERSION } }),
    );

    const runBody = () => ({ reason, requestId: randomUUID(), noticeOn, dryRun: false, steps: ['extend_ending_periods', 'extend_running_trials', 'cancel_open_checkouts'] });
    // A real run switches prices: without a step-up pass it is refused and changes nothing (release 13).
    const unconfirmed = await api.post('/api/v1/platform/pricing-switchover').send(runBody());
    expect(unconfirmed.status).toBe(403);
    expect(unconfirmed.body.error.code).toBe('PLATFORM_STEP_UP_REQUIRED');
    const confirmed = await confirmedAdmin();
    const run = () => confirmed.post('/api/v1/platform/pricing-switchover').send(runBody());
    const first = await run();
    expect(first.status).toBe(200);
    const get = (id: string) => asSystem(() => prisma.company.findUniqueOrThrow({ where: { id } }));
    expect((await get(paid.companyId)).subscriptionEndsAt?.getTime()).toBe(effective);
    expect((await get(trial.companyId)).trialEndsAt?.getTime()).toBe(start.getTime() + 15 * DAY);
    const payment = await asSystem(() => prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: open.id } }));
    expect(payment.status).toBe('cancelled');
    expect(JSON.stringify(payment.statusHistory)).toContain('pricing_switchover');

    // Again: the targets are fixed days, so nothing moves further.
    const second = await run();
    expect(second.body.data.steps.extend_ending_periods.changed).toBe(0);
    expect((await get(paid.companyId)).subscriptionEndsAt?.getTime()).toBe(effective);
    expect((await get(trial.companyId)).trialEndsAt?.getTime()).toBe(start.getTime() + 15 * DAY);
    expect(await asSystem(() => prisma.platformAuditLog.count({ where: { platformAction: 'platform_pricing_switchover' } }))).toBeGreaterThanOrEqual(2);
  });
});
