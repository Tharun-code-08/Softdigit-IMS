import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { REDIS_CLIENT } from '../src/common/cache/redis.provider';
import { ConfigResolverService } from '../src/common/config/config-resolver.service';
import { latestVersionCacheKey } from '../src/common/config/config-snapshot';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

type Version = { version: number; appVersion: string | null; readable: boolean };
type Report = {
  release: { appVersion: string | null; configSchema: { writes: number; readsFrom: number; readsTo: number } };
  summary: { companies: Record<string, number>; workflows: Record<string, number> };
  companies: { companyId: string; status: string; version: number; appVersion: string | null; remediation: string | null }[];
  workflows: { companyId: string | null; key: string; version: number; status: string; issues: { path: string }[] }[];
};

/**
 * E24 (#202): configuration published by other releases. A version from an older
 * release whose module registry had a field this one dropped; a version from a
 * newer release this one cannot read (the app was rolled back); and the platform
 * report that lists both before a rollout.
 */
describe('Config compatibility across releases (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  const previous = { allowlist: process.env.PLATFORM_ADMIN_EMAILS, appVersion: process.env.APP_VERSION };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.APP_VERSION = 'e2e-2.4.0';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    adminToken = (await login(app)).accessToken;
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = previous.allowlist;
    process.env.APP_VERSION = previous.appVersion;
    await app.close();
  });

  const admin = () => authed(app, adminToken);
  const tenantBase = (ctx: WorkflowContext) => `/api/v1/platform/tenants/${ctx.companyId}`;
  /** A version stored by another release, written straight into the table. */
  const storeVersion = async (ctx: WorkflowContext, version: number, snapshot: Record<string, unknown>, appVersion: string) => {
    await prisma.configVersion.create({
      data: {
        companyId: ctx.companyId,
        version,
        schemaVersion: snapshot.schemaVersion as number,
        snapshot: snapshot as Prisma.InputJsonValue,
        appVersion,
        publishedBy: ctx.user.id,
      },
    });
    // Rows written behind the publisher's back: drop the cached "latest" pointer.
    app.get(ConfigResolverService).invalidateLatest(ctx.companyId);
    await app.get<{ del(key: string): Promise<number> }>(REDIS_CLIENT).del(latestVersionCacheKey(ctx.companyId));
  };
  const effective = async (ctx: WorkflowContext) =>
    unwrap<{ config: { version: number; modules: Record<string, { config: { mandatoryFields: string[] } }> } }>(
      (await admin().get(`${tenantBase(ctx)}/effective`).expect(200)).body,
    ).config;
  const snapshotOf = async (ctx: WorkflowContext, version: number) =>
    unwrap<{ snapshot: Record<string, any> }>((await admin().get(`${tenantBase(ctx)}/versions/${version}`).expect(200)).body).snapshot;

  it('reads versions published by older and newer releases, and gates rollback and export', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const base = tenantBase(ctx);

    // v1 on this release records the release that published it.
    await admin().put(`${base}/draft/modules/purchase-orders`).send({ config: { mandatoryFields: ['remarks'], hiddenFields: [] } }).expect(200);
    const v1 = unwrap<{ version: { version: number; appVersion: string } }>((await admin().post(`${base}/publish`).send({ expectedBaseVersion: 0 }).expect(201)).body);
    expect(v1.version).toMatchObject({ version: 1, appVersion: 'e2e-2.4.0' });

    // v2 from an older release whose registry still had a field this one dropped.
    const older = JSON.parse(JSON.stringify(await snapshotOf(ctx, 1)));
    older.version = 2;
    older.company['purchase-orders'].config.mandatoryFields = ['remarks', 'retiredField'];
    await storeVersion(ctx, 2, older, 'e2e-2.3.0');
    // Requests run with it, read the way this release understands it.
    expect(await effective(ctx)).toMatchObject({ version: 2, modules: { 'purchase-orders': { config: { mandatoryFields: ['remarks'] } } } });
    const v2 = unwrap<{ appVersion: string; compatibility: { status: string; issues: { message: string }[]; remediation: string } }>(
      (await admin().get(`${base}/versions/2`).expect(200)).body,
    );
    expect(v2).toMatchObject({ appVersion: 'e2e-2.3.0', compatibility: { status: 'degraded', remediation: expect.stringMatching(/Publish a new version/) } });
    expect(v2.compatibility.issues[0].message).toMatch(/"retiredField" is not a customizable field in this release; dropped/);

    // Rolling back to it works, and says what was replaced.
    const restored = unwrap<{ version: { version: number; appVersion: string }; warnings: { path: string; message: string }[] }>(
      (await admin().post(`${base}/versions/2/rollback`).send({ expectedBaseVersion: 2 }).expect(201)).body,
    );
    expect(restored.version).toMatchObject({ version: 3, appVersion: 'e2e-2.4.0' });
    expect(restored.warnings).toEqual([expect.objectContaining({ path: 'modules.purchase-orders.config.mandatoryFields', message: expect.stringContaining('retiredField') })]);
    expect((await snapshotOf(ctx, 3)).company['purchase-orders'].config.mandatoryFields).toEqual(['remarks']);

    // v4 from a newer release (schema 99), then the app was rolled back to this one.
    const newer = { ...(await snapshotOf(ctx, 3)), schemaVersion: 99, version: 4, somethingNew: true };
    await storeVersion(ctx, 4, newer, 'e2e-9.0.0');
    // Requests keep working on the newest version this release can read.
    expect((await effective(ctx)).version).toBe(3);
    await authed(app, ctx.token).get('/api/v1/me/config').expect(200);

    const versions = unwrap<Version[]>((await admin().get(`${base}/versions`).expect(200)).body);
    expect(versions.map((v) => [v.version, v.readable, v.appVersion])).toEqual([
      [4, false, 'e2e-9.0.0'],
      [3, true, 'e2e-2.4.0'],
      [2, true, 'e2e-2.3.0'],
      [1, true, 'e2e-2.4.0'],
    ]);
    const v4 = unwrap<{ compatibility: { status: string; remediation: string } }>((await admin().get(`${base}/versions/4`).expect(200)).body);
    expect(v4.compatibility).toMatchObject({ status: 'incompatible', remediation: expect.stringMatching(/newer release .*schema 99/) });

    // The platform report lists the company before anyone rolls out.
    const report = unwrap<Report>((await admin().get('/api/v1/platform/config/compatibility').expect(200)).body);
    expect(report.release).toEqual({ appVersion: 'e2e-2.4.0', configSchema: { writes: 1, readsFrom: 1, readsTo: 1 } });
    expect(report.companies.find((c) => c.companyId === ctx.companyId)).toMatchObject({ status: 'incompatible', version: 4, appVersion: 'e2e-9.0.0' });
    await authed(app, ctx.token).get('/api/v1/platform/config/compatibility').expect(403);

    // Restoring or exporting what this release cannot read is refused with the reason.
    const rollback = await admin().post(`${base}/versions/4/rollback`).send({ expectedBaseVersion: 4 });
    expect(rollback.status).toBe(422);
    expect(rollback.body.error).toMatchObject({ code: 'CONFIG_INCOMPATIBLE', message: expect.stringMatching(/Version 4 cannot be restored on this release\. Written by a newer release/) });
    const exported = await admin().get(`${base}/versions/4/export`);
    expect(exported.status).toBe(422);
    expect(exported.body.error.code).toBe('CONFIG_INCOMPATIBLE');
    await admin().get(`${base}/versions/3/export`).expect(200);
    await admin().get(`${base}/versions/1/diff/4`).expect(422);

    // This release can still publish on top of it: the rollback stays usable.
    // The rollback reset the drafts, so the edit names the draft's current revision.
    const drafts = unwrap<{ modules: { key: string; draft: { revision: number } | null }[] }>((await admin().get(`${base}/draft/modules`).expect(200)).body);
    const revision = drafts.modules.find((m) => m.key === 'contracts')?.draft?.revision;
    await admin().put(`${base}/draft/modules/contracts`).send({ enabled: false, config: {}, revision }).expect(200);
    const v5 = unwrap<{ version: { version: number } }>((await admin().post(`${base}/publish`).send({ expectedBaseVersion: 4 }).expect(201)).body);
    expect(v5.version.version).toBe(5);
    expect((await effective(ctx)).version).toBe(5);
    const after = unwrap<Report>((await admin().get('/api/v1/platform/config/compatibility').expect(200)).body);
    expect(after.companies.find((c) => c.companyId === ctx.companyId)).toBeUndefined();
  });

  it('lists workflow versions that use steps this release does not have', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const key = `e2e-compat-${randomUUID().slice(0, 8)}`;
    const graph = await prisma.workflowGraph.create({ data: { companyId: ctx.companyId, key, name: 'Old automation', latestVersion: 1 } });
    const version = await prisma.workflowVersion.create({
      data: {
        graphId: graph.id,
        version: 1,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        document: {
          key,
          name: 'Old automation',
          nodes: [
            { key: 'start', kind: 'ENTRY' },
            { key: 'fax', kind: 'ACTION', action: { type: 'fax.send', params: { number: '+911234' } } },
            { key: 'end', kind: 'TERMINAL', terminalReason: 'done' },
          ],
          edges: [{ from: 'start', to: 'fax' }, { from: 'fax', to: 'end' }],
        },
      },
    });

    const report = unwrap<Report>((await admin().get('/api/v1/platform/config/compatibility').expect(200)).body);
    const entry = report.workflows.find((w) => w.companyId === ctx.companyId && w.key === key);
    expect(entry).toMatchObject({ version: 1, status: 'incompatible', issues: [expect.objectContaining({ path: 'nodes.fax.action' })] });
    expect(report.summary.workflows.incompatible).toBeGreaterThanOrEqual(1);

    // Archived with no thread on it, the version is out of use and no longer reported.
    await prisma.workflowVersion.update({ where: { id: version.id }, data: { status: 'ARCHIVED' } });
    const after = unwrap<Report>((await admin().get('/api/v1/platform/config/compatibility').expect(200)).body);
    expect(after.workflows.find((w) => w.companyId === ctx.companyId && w.key === key)).toBeUndefined();
  });
});
