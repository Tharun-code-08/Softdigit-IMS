import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiModelRole, AiUsagePurpose, AuditAction, BillingCycle, SubscriptionPlan } from '@prisma/client';
import { randomUUID } from 'crypto';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/**
 * Control Center release 3: overview figures, the tenant 360 view and the platform audit trail (list, filters, export,
 * immutability). Every route is platform-admin only.
 */
describe('Platform overview, tenant 360 and audit (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(180_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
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
  const usage = (ctx: WorkflowContext, micros: number, purpose: AiUsagePurpose) =>
    asSystem(() =>
      prisma.aiUsageLog.create({
        data: { companyId: ctx.companyId, userId: ctx.user.id, model: 'deepseek-chat', role: AiModelRole.REASONING, costMicros: BigInt(micros), pricingVersion: 'test', purpose },
      }),
    );

  it('refuses every route to a tenant user', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    for (const path of ['overview/tenants', 'ai-usage', `tenants/${ctx.companyId}/overview`, 'audit', 'audit/meta', 'audit/export']) {
      expect((await owner.get(`/api/v1/platform/${path}`)).status).toBe(403);
    }
  });

  it('shows one tenant at a glance, with individual signals, and records the view on the platform trail only', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await usage(ctx, 120_000, AiUsagePurpose.ASSISTANT);
    await usage(ctx, 30_000, AiUsagePurpose.SUPPORT);
    await asSystem(() =>
      prisma.subscriptionPayment.create({
        data: { companyId: ctx.companyId, plan: SubscriptionPlan.PRO, billingCycle: BillingCycle.MONTHLY, amountPaise: 39900, razorpayOrderId: `order_${randomUUID()}`, status: 'failed' },
      }),
    );
    const api = await admin();
    const res = await api.get(`/api/v1/platform/tenants/${ctx.companyId}/overview`);
    expect(res.status).toBe(200);
    const body = res.body.data;
    expect(body.company.id).toBe(ctx.companyId);
    expect(body.users.active).toBeGreaterThanOrEqual(1);
    expect(body.shops.total).toBeGreaterThanOrEqual(1);
    expect(body.ai).toMatchObject({ assistantMicros: 120_000, supportMicros: 30_000 });
    expect(body.payments.failed30d).toBe(1);
    expect(body.signals.map((s: { key: string }) => s.key)).toContain('failed_payment');
    expect(body).not.toHaveProperty('score');
    expect(body.timeline.some((t: { kind: string; text: string }) => t.kind === 'payment' && t.text.startsWith('Payment failed'))).toBe(true);
    expect(Array.isArray(body.flags)).toBe(true);

    const trail = await asSystem(() => prisma.platformAuditLog.findMany({ where: { companyId: ctx.companyId, platformAction: 'platform_tenant_view' } }));
    expect(trail).toHaveLength(1);
    const tenantCopy = await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, newValues: { path: ['platformAction'], equals: 'platform_tenant_view' } } }));
    expect(tenantCopy).toHaveLength(0);

    expect((await api.get(`/api/v1/platform/tenants/${randomUUID()}/overview`)).status).toBe(404);
    expect((await api.get('/api/v1/platform/tenants/not-a-uuid/overview')).status).toBe(400);
  });

  it('counts tenants and AI cost for the overview cards', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    // A sign-in for this company inside the active window.
    await asSystem(() => prisma.auditLog.create({ data: { companyId: ctx.companyId, userId: ctx.user.id, action: AuditAction.LOGIN, entityType: 'User', entityId: ctx.user.id } }));
    await usage(ctx, 5_000_000, AiUsagePurpose.SUPPORT);
    const api = await admin();

    const tenants = (await api.get('/api/v1/platform/overview/tenants').query({ days: 30 })).body.data;
    const total = await asSystem(() => prisma.company.count());
    expect(tenants.total).toBe(total);
    // Every company is in exactly one bucket (release 4 split "billing stopped" from "suspended").
    expect(tenants.active + tenants.dormant + tenants.suspended + tenants.billingSuspended).toBe(total);
    expect(tenants.active).toBeGreaterThanOrEqual(1);
    expect(tenants.newInRange).toBeGreaterThanOrEqual(1);
    if (tenants.conversion.ended < 5) expect(tenants.conversion.rate).toBeNull();

    const ai = (await api.get('/api/v1/platform/ai-usage').query({ days: 7 })).body.data;
    expect(ai.daily).toHaveLength(7);
    const support = ai.byPurpose.find((p: { purpose: string }) => p.purpose === 'SUPPORT');
    expect(support.costMicros).toBeGreaterThanOrEqual(5_000_000);
    expect(ai.totals.costMicros).toBeGreaterThanOrEqual(support.costMicros);
    // Top companies are sorted by cost; the shared test database has other suites' spend, so ours is listed or outranked.
    const top: Array<{ companyId: string; costMicros: number }> = ai.topCompanies;
    expect(top.map((c) => c.costMicros)).toEqual([...top.map((c) => c.costMicros)].sort((a, b) => b - a));
    if (!top.some((c) => c.companyId === ctx.companyId)) {
      expect(top).toHaveLength(10);
      expect(top[9].costMicros).toBeGreaterThanOrEqual(5_000_000);
    }
    const daySum = ai.daily.reduce((s: number, d: { assistantMicros: number; supportMicros: number }) => s + d.assistantMicros + d.supportMicros, 0);
    expect(daySum).toBe(ai.totals.costMicros);

    expect((await api.get('/api/v1/platform/ai-usage').query({ days: 5 })).status).toBe(400);
  });

  it('lists, filters, pages and exports the audit trail, and the export is audited and formula-safe', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = await admin();
    const me = (await api.get('/api/v1/auth/me')).body.data;
    const adminId: string = me.id ?? me.user?.id;
    await asSystem(() =>
      prisma.platformAuditLog.createMany({
        data: [1, 2, 3].map((i) => ({
          userId: adminId,
          adminEmail: 'redacted@platform.invalid',
          action: AuditAction.UPDATE,
          platformAction: 'platform_feature_flag_set',
          companyId: ctx.companyId,
          entityType: 'FeatureFlag',
          entityId: `flag-${i}`,
          reason: i === 1 ? '=HYPERLINK("x")' : `reason ${i}`,
          oldValues: { enabled: false },
          newValues: { enabled: true },
          createdAt: new Date(Date.now() - i * 1000),
        })),
      }),
    );

    const page1 = (await api.get('/api/v1/platform/audit').query({ companyId: ctx.companyId, platformAction: 'platform_feature_flag_set', take: 2 })).body.data;
    expect(page1.items).toHaveLength(2);
    expect(page1.items[0]).toMatchObject({ entityId: 'flag-1', oldValues: { enabled: false }, newValues: { enabled: true }, company: { id: ctx.companyId } });
    expect(page1.nextCursor).toBe(page1.items[1].id);
    const page2 = (await api.get('/api/v1/platform/audit').query({ companyId: ctx.companyId, platformAction: 'platform_feature_flag_set', take: 2, cursor: page1.nextCursor })).body.data;
    expect(page2.items.map((r: { entityId: string }) => r.entityId)).toEqual(['flag-3']);
    expect(page2.nextCursor).toBeNull();
    const none = (await api.get('/api/v1/platform/audit').query({ companyId: ctx.companyId, outcome: 'denied' })).body.data;
    expect(none.items).toHaveLength(0);
    const future = (await api.get('/api/v1/platform/audit').query({ companyId: ctx.companyId, from: '2999-01-01' })).body.data;
    expect(future.items).toHaveLength(0);
    expect((await api.get('/api/v1/platform/audit').query({ platformAction: 'DROP TABLE' })).status).toBe(400);

    const meta = (await api.get('/api/v1/platform/audit/meta')).body.data;
    expect(meta.actions.map((a: { platformAction: string }) => a.platformAction)).toContain('platform_feature_flag_set');
    expect(meta.earliestAt).toBeTruthy();

    const csv = await api.get('/api/v1/platform/audit/export').query({ companyId: ctx.companyId });
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['x-export-rows']).toBe('3');
    expect(csv.text.split('\n')[0]).toContain('"Platform action"');
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);
    const exported = await asSystem(() => prisma.platformAuditLog.findFirst({ where: { platformAction: 'platform_audit_export', userId: adminId }, orderBy: { createdAt: 'desc' } }));
    expect(exported?.newValues).toMatchObject({ filters: { companyId: ctx.companyId }, rows: 3, truncated: false });

    // Read-only: no route changes a record, and the database refuses even with system access.
    const id = page1.items[0].id;
    expect((await api.put(`/api/v1/platform/audit/${id}`).send({})).status).toBe(404);
    expect((await api.delete(`/api/v1/platform/audit/${id}`)).status).toBe(404);
    expect((await asSystem(() => prisma.platformAuditLog.updateMany({ where: { id }, data: { reason: 'changed' } }))).count).toBe(0);
    expect((await asSystem(() => prisma.platformAuditLog.deleteMany({ where: { id } }))).count).toBe(0);
  });
});
