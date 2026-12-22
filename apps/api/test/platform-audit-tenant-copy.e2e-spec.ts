import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/**
 * What a platform admin does to a workspace is kept in that workspace's own audit trail, with row-level security on:
 * the admin's request runs in the admin's company, so the copy has to be written in the target company's scope.
 */
describe("Control Center actions in the workspace's own audit trail (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(180_000);
  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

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
  const shopOnGrowth = async (plan: 'PRO' | 'PLUS' = 'PRO'): Promise<WorkflowContext> => {
    const shop = await seedWorkflowMasterData(app);
    await sys(() => prisma.company.update({ where: { id: shop.companyId }, data: { subscriptionPlan: plan, subscriptionStatus: 'ACTIVE' } }));
    return shop;
  };
  /** What the workspace itself can read: its own scope, no system access. */
  const ownTrail = (companyId: string) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const rows = await prisma.auditLog.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } });
      return rows.filter((r) => (r.newValues as { platformAction?: string } | null)?.platformAction);
    });
  const actions = (rows: Array<{ newValues: unknown }>) => rows.map((r) => (r.newValues as { platformAction: string }).platformAction);

  it('runs as a role row-level security applies to', async () => {
    if (!E2E_DB_ENABLED) return;
    // A superuser would pass everything below whatever the code did (CI connects as retail_app).
    const [role] = await prisma.$queryRaw<Array<{ bypasses: boolean }>>`SELECT (rolsuper OR rolbypassrls) AS bypasses FROM pg_roles WHERE rolname = current_user`;
    expect(role.bypasses).toBe(false);
  });

  it('keeps a feature grant, its change and its revoke, without the earlier internal reason', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopOnGrowth();
    const api = await admin();
    const reason = `INTERNAL-${randomUUID()}`;
    const url = `/api/v1/platform/tenants/${shop.companyId}/feature-grants`;
    await api.post(url).send({ feature: 'einvoicing', reason, requestId: randomUUID() }).expect(200);
    // A change records what the grant was, which includes why it was first given.
    await api.post(url).send({ feature: 'einvoicing', reason: 'Extended', requestId: randomUUID() }).expect(200);
    await api.post(`/api/v1/platform/tenants/${shop.companyId}/feature-grants/einvoicing/revoke`).send({ reason: 'Deal over', requestId: randomUUID() }).expect(200);

    const rows = await ownTrail(shop.companyId);
    expect(actions(rows)).toEqual(['platform_feature_grant', 'platform_feature_grant', 'platform_feature_grant_revoke']);
    expect(JSON.stringify(rows)).not.toContain(reason);
    const changed = await sys(() => prisma.platformAuditLog.findMany({ where: { companyId: shop.companyId, platformAction: 'platform_feature_grant' }, orderBy: { createdAt: 'asc' } }));
    expect(JSON.stringify(changed[1]!.oldValues)).toContain(reason);
  });

  it('keeps an AI top-up without the staff note, and no row for only looking', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopOnGrowth();
    const api = await admin();
    const base = `/api/v1/platform/tenants/${shop.companyId}/ai-allowance`;
    const note = `INTERNAL-${randomUUID()}`;
    await api.get(base).expect(200);
    const added = await api.post(`${base}/users/${shop.user.id}/top-ups`).send({ cents: 500, note, requestId: randomUUID() });
    expect(added.status).toBeLessThan(300);

    const rows = await ownTrail(shop.companyId);
    expect(actions(rows)).toEqual(['platform_ai_allowance_top_up']);
    expect(rows[0]).toMatchObject({ newValues: { cents: 500 } });
    expect(JSON.stringify(rows)).not.toContain(note);
    const platform = await sys(() => prisma.platformAuditLog.findMany({ where: { companyId: shop.companyId } }));
    expect(JSON.stringify(platform)).toContain(note);
    expect(platform.map((r) => r.platformAction)).toContain('platform_ai_allowance_view');
  });

  it('keeps a plan override and its removal, without the internal note', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopOnGrowth('PLUS');
    const api = await admin();
    const url = `/api/v1/platform/tenants/${shop.companyId}/plan-override`;
    const note = `INTERNAL-${randomUUID()}`;
    await api.put(url).send({ maxUsers: 40, notes: note, reason: 'Enterprise deal', requestId: randomUUID() }).expect(200);
    // A second save has the note in what it was as well as in what it becomes.
    await api.put(url).send({ maxUsers: 50, notes: note, reason: 'More seats', requestId: randomUUID() }).expect(200);
    await api.delete(url).send({ reason: 'Deal over', requestId: randomUUID() }).expect(200);

    const rows = await ownTrail(shop.companyId);
    expect(actions(rows)).toEqual(['platform_plan_override_set', 'platform_plan_override_set', 'platform_plan_override_clear']);
    expect(rows[1]).toMatchObject({ oldValues: { maxUsers: 40 }, newValues: { override: { maxUsers: 50 } } });
    expect(JSON.stringify(rows)).not.toContain(note);
    // The platform's own trail keeps it.
    const platform = await sys(() => prisma.platformAuditLog.findMany({ where: { companyId: shop.companyId } }));
    expect(JSON.stringify(platform)).toContain(note);
  });

  it('writes no copy for an action the workspace must not learn of', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopOnGrowth();
    const api = await admin();
    await api.post(`/api/v1/platform/tenants/${shop.companyId}/notes`).send({ body: 'Asked for a callback' }).expect(201);

    expect(await sys(() => prisma.platformAuditLog.count({ where: { companyId: shop.companyId, platformAction: 'platform_tenant_note' } }))).toBe(1);
    expect(await sys(() => prisma.auditLog.count({ where: { companyId: shop.companyId, newValues: { path: ['platformAction'], equals: 'platform_tenant_note' } } }))).toBe(0);
  });

  it('keeps an action on a person in every company they work in', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = await shopOnGrowth();
    const second = await shopOnGrowth();
    const owner = await sys(() => prisma.user.findUniqueOrThrow({ where: { id: first.user.id }, select: { roleId: true } }));
    for (const companyId of [first.companyId, second.companyId]) {
      await sys(() =>
        prisma.companyMembership.upsert({
          where: { userId_companyId: { userId: first.user.id, companyId } },
          create: { userId: first.user.id, companyId, roleId: owner.roleId, status: 'ACTIVE' },
          update: { status: 'ACTIVE' },
        }),
      );
    }
    const api = await admin();
    await api.post(`/api/v1/platform/users/${first.user.id}/sessions/end`).send({ reason: 'Lost laptop', requestId: randomUUID() }).expect(200);

    for (const companyId of [first.companyId, second.companyId]) {
      expect(actions(await ownTrail(companyId))).toEqual(['platform_user_sessions_end']);
    }
  });
});
