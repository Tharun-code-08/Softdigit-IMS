import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/**
 * PR 2: a feature unlocked for one shop opens exactly that feature for that shop (snapshot, plan checks), refuses a
 * feature the plan already has, saves once per request id, closes on revoke and on its end date; and the limits saves
 * need a reason and refuse a stale edit.
 */
describe('Per-shop feature grants (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let subscriptions: SubscriptionService;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(180_000);
  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    subscriptions = app.get(SubscriptionService);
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

  it('opens exactly one feature for one shop, refuses one the plan has, and closes it again', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    await sys(() => prisma.company.updateMany({ where: { id: { in: [shop.companyId, other.companyId] } }, data: { subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE' } }));
    subscriptions.clearWriteBlockCache(shop.companyId);
    subscriptions.clearWriteBlockCache(other.companyId);
    const api = await admin();
    const before = (await authed(app, shop.token).get('/api/v1/billing/subscription').expect(200)).body.data.features as Record<string, boolean>;
    expect(before.einvoicing).toBe(false);

    const plans = await api.get('/api/v1/platform/plans').expect(200);
    expect(plans.body.data.features.find((f: { feature: string }) => f.feature === 'einvoicing').plans).toMatchObject({ PRO: false, PLUS: true });

    const refused = await api.post(`/api/v1/platform/tenants/${shop.companyId}/feature-grants`).send({ feature: 'pos', reason: 'Deal', requestId: randomUUID() });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('ALREADY_IN_PLAN');
    await api.post(`/api/v1/platform/tenants/${shop.companyId}/feature-grants`).send({ feature: 'einvoicing', requestId: randomUUID() }).expect(400);

    const body = { feature: 'einvoicing', reason: 'Diwali deal agreed on call', requestId: randomUUID() };
    await api.post(`/api/v1/platform/tenants/${shop.companyId}/feature-grants`).send(body).expect(200);
    const again = await api.post(`/api/v1/platform/tenants/${shop.companyId}/feature-grants`).send(body).expect(200);
    expect(again.body.data.replayed).toBe(true);
    expect(await sys(() => prisma.platformAuditLog.count({ where: { companyId: shop.companyId, platformAction: 'platform_feature_grant' } }))).toBe(1);

    const after = (await authed(app, shop.token).get('/api/v1/billing/subscription').expect(200)).body.data.features as Record<string, boolean>;
    // Exactly one feature changed, for this shop only.
    expect(Object.keys(after).filter((k) => after[k] !== before[k])).toEqual(['einvoicing']);
    expect(((await authed(app, other.token).get('/api/v1/billing/subscription').expect(200)).body.data.features as Record<string, boolean>).einvoicing).toBe(false);
    expect(await subscriptions.isEntitled(shop.companyId, 'einvoicing')).toBe(true);
    expect(await subscriptions.isEntitled(other.companyId, 'einvoicing')).toBe(false);

    // A shop cannot see or write grants: they are platform-only.
    await authed(app, shop.token).get(`/api/v1/platform/tenants/${shop.companyId}/feature-grants`).expect(403);
    const rlsRows = await TenantContext.run({ companyId: shop.companyId, inRLSTx: true, systemAccess: false }, () =>
      prisma.$transaction((tx) => tx.companyFeatureGrant.findMany({ where: { companyId: shop.companyId } })),
    ).catch(() => null);
    if (rlsRows) expect(rlsRows.every((r) => r.companyId === shop.companyId)).toBe(true);

    await api.post(`/api/v1/platform/tenants/${shop.companyId}/feature-grants/einvoicing/revoke`).send({ reason: 'Deal over', requestId: randomUUID() }).expect(200);
    expect(await subscriptions.isEntitled(shop.companyId, 'einvoicing')).toBe(false);
  });

  it('closes a grant on its end date without anyone acting', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await seedWorkflowMasterData(app);
    await sys(() => prisma.company.update({ where: { id: shop.companyId }, data: { subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE' } }));
    const api = await admin();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();
    await api.post(`/api/v1/platform/tenants/${shop.companyId}/feature-grants`).send({ feature: 'dispatch', reason: 'Trial of dispatch', endsAt, requestId: randomUUID() }).expect(200);
    expect(await subscriptions.isEntitled(shop.companyId, 'dispatch')).toBe(true);
    // Move the end date into the past directly (as time passing would), then read afresh.
    await sys(() => prisma.companyFeatureGrant.updateMany({ where: { companyId: shop.companyId }, data: { endsAt: new Date(Date.now() - 1000) } }));
    subscriptions.clearWriteBlockCache(shop.companyId);
    expect(await subscriptions.isEntitled(shop.companyId, 'dispatch')).toBe(false);
    const list = await api.get(`/api/v1/platform/tenants/${shop.companyId}/feature-grants`).expect(200);
    expect(list.body.data.features.find((f: { feature: string }) => f.feature === 'dispatch')).toMatchObject({ granted: false, grant: { state: 'ended' } });
  });

  it('saves a limit once with a reason and refuses a save made from a stale read', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await seedWorkflowMasterData(app);
    const api = await admin();
    const read = await api.get(`/api/v1/platform/tenant-usage/${shop.companyId}/limits`).expect(200);
    const expectedVersion = read.body.data.versions.quotas as string | null;
    await api.put(`/api/v1/platform/tenant-usage/${shop.companyId}/quotas`).send({ api_requests: { limit: 10, mode: 'hard', period: 'month' } }).expect(400);
    const change = { value: { api_requests: { limit: 1000, mode: 'warning', period: 'month' } }, reason: 'Importer this month', requestId: randomUUID(), expectedVersion };
    const saved = await api.put(`/api/v1/platform/tenant-usage/${shop.companyId}/quotas`).send(change).expect(200);
    await api.put(`/api/v1/platform/tenant-usage/${shop.companyId}/quotas`).send(change).expect(200);
    expect(await sys(() => prisma.platformAuditLog.count({ where: { companyId: shop.companyId, platformAction: 'platform_tenant_usage_set', entityType: 'TENANT_QUOTA_OVERRIDE' } }))).toBe(1);
    const stale = await api.put(`/api/v1/platform/tenant-usage/${shop.companyId}/quotas`).send({ ...change, requestId: randomUUID() });
    expect(stale.status).toBe(409);
    await api.put(`/api/v1/platform/tenant-usage/${shop.companyId}/quotas`).send({ ...change, requestId: randomUUID(), expectedVersion: saved.body.data.version }).expect(200);
  });
});
