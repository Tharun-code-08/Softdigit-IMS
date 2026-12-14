import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { Response } from 'supertest';
import { ConfigAdminController } from '../src/modules/config-admin/config-admin.controller';
import { PlatformConfigCompatibilityController } from '../src/modules/config-admin/platform-config-compatibility.controller';
import { PlatformCustomFieldsController } from '../src/modules/config-admin/platform-custom-fields.controller';
import { PlatformFeatureFlagsController } from '../src/modules/config-admin/platform-feature-flags.controller';
import { PlatformPoliciesController } from '../src/modules/config-admin/platform-policies.controller';
import { PlatformTemplatesController } from '../src/modules/config-admin/platform-templates.controller';
import { PlatformWorkflowsController } from '../src/modules/config-admin/platform-workflows.controller';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

const CONFIG_CONTROLLERS = [
  ConfigAdminController,
  PlatformConfigCompatibilityController,
  PlatformCustomFieldsController,
  PlatformFeatureFlagsController,
  PlatformPoliciesController,
  PlatformTemplatesController,
  PlatformWorkflowsController,
];

/** Mutating routes that change nothing stored, so they write no audit row. */
const NOT_MUTATIONS: Record<string, string> = {
  'POST /platform/tenants/:companyId/draft/preview': 'compiles the drafts and returns the result; saves nothing',
};

/** Every POST/PUT/PATCH/DELETE route on the platform config controllers, read from metadata. */
function mutatingRoutes(): string[] {
  const routes: string[] = [];
  for (const ctrl of CONFIG_CONTROLLERS) {
    const base = String(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '');
    for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
      const handler: unknown = Reflect.get(ctrl.prototype, name);
      if (typeof handler !== 'function' || name === 'constructor') continue;
      const sub = Reflect.getMetadata(PATH_METADATA, handler);
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (sub === undefined || method === undefined) continue;
      const verb = RequestMethod[method];
      if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(verb)) continue;
      const path = `/${[base, String(sub)].map((p) => p.replace(/^\/|\/$/g, '')).filter(Boolean).join('/')}`;
      routes.push(`${verb} ${path}`);
    }
  }
  return routes.sort();
}

const approvalGraph = (name = 'Audit approval') => ({
  name,
  nodes: [
    { key: 'start', kind: 'ENTRY' },
    { key: 'large', kind: 'CONDITION', condition: { type: 'amount.gte', params: { value: 50_000 } } },
    { key: 'finance', kind: 'ESCALATE', escalateTo: 'finance' },
    { key: 'remind', kind: 'ACTION', action: { type: 'notify.customer', channel: 'EMAIL', tone: 'friendly' } },
    { key: 'done-finance', kind: 'TERMINAL', terminalReason: 'sent-to-finance' },
    { key: 'done-reminded', kind: 'TERMINAL', terminalReason: 'reminded' },
  ],
  edges: [
    { from: 'start', to: 'large' },
    { from: 'large', to: 'finance', when: true },
    { from: 'large', to: 'remind', when: false },
    { from: 'finance', to: 'done-finance' },
    { from: 'remind', to: 'done-reminded' },
  ],
});

/**
 * #172 row 9: every config mutation leaves an audit row with the actor, the IP, a before
 * and an after. Each mutating route is driven once against a fresh tenant, and the route
 * table makes sure a new route cannot be added without a case here.
 */
describe('Platform config audit completeness (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let adminId: string;
  let t: WorkflowContext;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const session = await login(app);
    adminToken = session.accessToken;
    adminId = session.user.id;
    t = await seedWorkflowMasterData(app);
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    await app.close();
  });

  it('writes actor, IP, before and after for every config mutation', async () => {
    if (!E2E_DB_ENABLED) return;
    const admin = () => authed(app, adminToken);
    const base = `/api/v1/platform/tenants/${t.companyId}`;
    const covered = new Set<string>();
    const ok = (res: Response) => {
      expect({ status: res.status, body: res.status < 300 ? 'ok' : res.body }).toEqual({ status: res.status, body: 'ok' });
      return res;
    };

    /** Runs one mutation and checks the audit row it must leave. */
    const audited = async (route: string, platformAction: string, send: () => Promise<Response>, isNew = false) => {
      covered.add(route);
      const since = new Date(Date.now() - 1000);
      const res = ok(await send());
      const row = await prisma.auditLog.findFirst({
        where: { companyId: t.companyId, createdAt: { gte: since }, newValues: { path: ['platformAction'], equals: platformAction } },
        orderBy: { createdAt: 'desc' },
      });
      const label = `${route} -> ${platformAction}`;
      expect({ label, found: Boolean(row) }).toEqual({ label, found: true });
      expect({ label, userId: row!.userId }).toEqual({ label, userId: adminId });
      expect({ label, hasIp: Boolean(row!.ipAddress) }).toEqual({ label, hasIp: true });
      // Before: oldValues is always present (its inner value is null for something new).
      expect({ label, hasBefore: row!.oldValues !== null && typeof row!.oldValues === 'object' }).toEqual({ label, hasBefore: true });
      // A change to something that already existed must say what it was.
      if (!isNew) {
        const known = Object.values(row!.oldValues as Record<string, unknown>).some((v) => v !== null && v !== undefined);
        expect({ label, beforeKnown: known }).toEqual({ label, beforeKnown: true });
      }
      // After: the new state, beyond the platformAction/adminEmail/recordCode envelope.
      const after = Object.keys(row!.newValues as Record<string, unknown>).filter(
        (k) => !['platformAction', 'adminEmail', 'recordCode'].includes(k),
      );
      expect({ label, hasAfter: after.length > 0 }).toEqual({ label, hasAfter: true });
      return res;
    };

    // Module drafts: company and shop rows, set and reset.
    await audited('PUT /platform/tenants/:companyId/draft/shops/:shopId/modules/:key', 'platform_config_draft_set', () =>
      admin().put(`${base}/draft/shops/${t.shopId}/modules/rfqs`).send({ enabled: false, config: {} }), true);
    await audited('DELETE /platform/tenants/:companyId/draft/shops/:shopId/modules/:key', 'platform_config_draft_reset', () =>
      admin().delete(`${base}/draft/shops/${t.shopId}/modules/rfqs`).query({ revision: 1 }));
    await audited('PUT /platform/tenants/:companyId/draft/modules/:key', 'platform_config_draft_set', () =>
      admin().put(`${base}/draft/modules/contracts`).send({ enabled: false, config: {} }), true);
    await audited('DELETE /platform/tenants/:companyId/draft/modules/:key', 'platform_config_draft_reset', () =>
      admin().delete(`${base}/draft/modules/contracts`).query({ revision: 1 }));

    // Publish twice, then roll back to the first.
    const versions = unwrap<{ version: number }[]>((await admin().get(`${base}/versions`).expect(200)).body);
    const v0 = versions.reduce((max, v) => Math.max(max, v.version), 0);
    await audited('POST /platform/tenants/:companyId/publish', 'platform_config_publish', () =>
      admin().post(`${base}/publish`).send({ expectedBaseVersion: v0, note: 'audit e2e' }));
    ok(await admin().put(`${base}/draft/modules/contracts`).send({ enabled: false, config: {} }));
    ok(await admin().post(`${base}/publish`).send({ expectedBaseVersion: v0 + 1 }));
    await audited('POST /platform/tenants/:companyId/versions/:version/rollback', 'platform_config_rollback', () =>
      admin().post(`${base}/versions/${v0 + 1}/rollback`).send({ expectedBaseVersion: v0 + 2 }));
    await audited('POST /platform/tenants/:companyId/draft/import', 'platform_config_import', () =>
      admin().post(`${base}/draft/import`).send({ templateKey: 'retail' }), true); // replaces the drafts; drafts never reach tenants unpublished

    // Feature flags.
    await audited('PUT /platform/tenants/:companyId/features/:feature', 'platform_feature_flag_set', () =>
      admin().put(`${base}/features/ai-advisor`).send({ enabled: true, reason: 'Pilot shop', requestId: randomUUID() }));

    // Custom fields: create, update, archive, restore.
    const created = await audited('POST /platform/tenants/:companyId/draft/custom-fields', 'platform_custom_field_set', () =>
      admin().post(`${base}/draft/custom-fields`).send({ moduleKey: 'products', fieldKey: `audit_${randomUUID().slice(0, 6)}`, label: 'Audit', fieldType: 'text' }), true);
    const fieldId = unwrap<{ id: string }>(created.body).id;
    await audited('PATCH /platform/tenants/:companyId/draft/custom-fields/:id', 'platform_custom_field_set', () =>
      admin().patch(`${base}/draft/custom-fields/${fieldId}`).send({ label: 'Audited' }));
    await audited('POST /platform/tenants/:companyId/draft/custom-fields/:id/archive', 'platform_custom_field_set', () =>
      admin().post(`${base}/draft/custom-fields/${fieldId}/archive`));
    await audited('POST /platform/tenants/:companyId/draft/custom-fields/:id/restore', 'platform_custom_field_set', () =>
      admin().post(`${base}/draft/custom-fields/${fieldId}/restore`));

    // Notification policies: create, reorder, update, delete.
    const policy = await audited('POST /platform/tenants/:companyId/policies', 'platform_policy_set', () =>
      admin().post(`${base}/policies`).send({ name: 'Audit: email', priority: 10, condition: { fact: 'amount', op: 'gte', value: 50_000 }, action: { channel: 'EMAIL' } }), true);
    const policyId = unwrap<{ id: string }>(policy.body).id;
    const allPolicies = unwrap<{ id: string }[]>((await admin().get(`${base}/policies`).expect(200)).body);
    await audited('PUT /platform/tenants/:companyId/policies/order', 'platform_policy_set', () =>
      admin().put(`${base}/policies/order`).send({ ids: allPolicies.map((p) => p.id) }));
    await audited('PUT /platform/tenants/:companyId/policies/:id', 'platform_policy_set', () =>
      admin().put(`${base}/policies/${policyId}`).send({ enabled: false }));
    await audited('DELETE /platform/tenants/:companyId/policies/:id', 'platform_policy_set', () =>
      admin().delete(`${base}/policies/${policyId}`));

    // Workflows: create, update, disable, enable, roll back, clone.
    const key = `audit-${randomUUID().slice(0, 8)}`;
    const workflow = await audited('POST /platform/tenants/:companyId/workflows', 'platform_workflow_set', () =>
      admin().post(`${base}/workflows`).send({ ...approvalGraph(), key }), true);
    const workflowId = unwrap<{ id: string }>(workflow.body).id;
    await audited('PUT /platform/tenants/:companyId/workflows/:id', 'platform_workflow_set', () =>
      admin().put(`${base}/workflows/${workflowId}`).send(approvalGraph('Audit renamed')));
    await audited('POST /platform/tenants/:companyId/workflows/:id/disable', 'platform_workflow_set', () =>
      admin().post(`${base}/workflows/${workflowId}/disable`));
    await audited('POST /platform/tenants/:companyId/workflows/:id/enable', 'platform_workflow_set', () =>
      admin().post(`${base}/workflows/${workflowId}/enable`));
    // Version 1 (created) published again as version 3; the audit row's before is version 2 (the update).
    const rolledBack = await audited('POST /platform/tenants/:companyId/workflows/:id/rollback', 'platform_workflow_rollback', () =>
      admin().post(`${base}/workflows/${workflowId}/rollback`).send({ version: 1, expectedLatest: 2, reason: 'audit e2e' }));
    expect(unwrap<{ latestVersion: number; restoredFrom: number }>(rolledBack.body)).toMatchObject({ latestVersion: 3, restoredFrom: 1 });
    await audited('POST /platform/tenants/:companyId/workflows/:id/clone', 'platform_workflow_set', () =>
      admin().post(`${base}/workflows/${workflowId}/clone`).send({ key: `${key}-copy` }), true);

    // Every mutating route is covered, or listed as not a mutation with a reason.
    const uncovered = mutatingRoutes().filter((r) => !covered.has(r) && !(r in NOT_MUTATIONS));
    expect(uncovered).toEqual([]);
  });
});
