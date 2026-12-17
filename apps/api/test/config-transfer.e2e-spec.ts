import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BUSINESS_TEMPLATES, type ConfigExport } from '../src/common/config/config-transfer';
import { MODULE_REGISTRY, type ModuleKey } from '../src/common/config/module-registry';
import { planAllowsFeature } from '../src/common/plans/plan-config';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

type Preview = { baseVersion: number; issues: { path: string }[]; changes: { path: string }[] };
type Imported = { mode: string; planLocked: string[]; preview: Preview };
type Snapshot = { company: Record<string, { enabled: boolean; config: unknown }>; customFields?: Record<string, unknown[]> };

describe('Config export, import and templates (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(120_000);

  const admin = () => authed(app, adminToken);
  const tenant = (companyId: string) => `/api/v1/platform/tenants/${companyId}`;
  const newCompany = () => seedWorkflowMasterData(app);
  const versionCount = (companyId: string) => prisma.configVersion.count({ where: { companyId } });

  const setModule = (companyId: string, key: string, body: object) =>
    admin().put(`${tenant(companyId)}/draft/modules/${key}`).send(body).expect(200);
  const addField = (companyId: string, fieldKey: string, fieldType = 'text', moduleKey = 'products') =>
    admin().post(`${tenant(companyId)}/draft/custom-fields`).send({ moduleKey, fieldKey, label: fieldKey, fieldType }).expect(201);
  const publish = async (companyId: string, expectedBaseVersion: number) =>
    unwrap<{ version: { version: number } }>(
      (await admin().post(`${tenant(companyId)}/publish`).send({ expectedBaseVersion }).expect(201)).body,
    ).version.version;
  const exportOf = async (companyId: string, version: number) =>
    unwrap<ConfigExport>((await admin().get(`${tenant(companyId)}/versions/${version}/export`).expect(200)).body);
  const importFile = async (companyId: string, file: unknown) =>
    unwrap<Imported>((await admin().post(`${tenant(companyId)}/draft/import`).send({ file }).expect(200)).body);
  const applyTemplate = async (companyId: string, templateKey: string) =>
    unwrap<Imported>((await admin().post(`${tenant(companyId)}/draft/import`).send({ templateKey }).expect(200)).body);
  const snapshotOf = async (companyId: string, version: number) =>
    unwrap<{ snapshot: Snapshot }>((await admin().get(`${tenant(companyId)}/versions/${version}`).expect(200)).body).snapshot;

  /** A company with a published config: a module off, a rename, and a custom field. */
  const companyWithConfig = async () => {
    const ctx = await newCompany();
    await setModule(ctx.companyId, 'contracts', { enabled: false, config: {} });
    await setModule(ctx.companyId, 'invoices', { config: { label: 'Billing Desk' } });
    await addField(ctx.companyId, 'grade');
    await publish(ctx.companyId, 0);
    return ctx;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    adminToken = (await login(app)).accessToken;
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    await app.close();
  });

  it('an export can be imported, previewed and published, and reproduces the config', async () => {
    if (!E2E_DB_ENABLED) return;
    const source = await companyWithConfig();
    const target = await newCompany();
    const file = await exportOf(source.companyId, 1);

    const imported = await importFile(target.companyId, JSON.parse(JSON.stringify(file)));
    expect(imported.mode).toBe('replace');
    expect(imported.preview.issues).toEqual([]);
    expect(imported.preview.changes.map((c) => c.path)).toEqual(
      expect.arrayContaining(['company.contracts.enabled', 'company.invoices.config.label']),
    );

    await publish(target.companyId, 0);
    const [from, to] = await Promise.all([snapshotOf(source.companyId, 1), snapshotOf(target.companyId, 1)]);
    expect(to.company).toEqual(from.company);
    expect(to.customFields).toEqual(from.customFields);
    expect(to.company.contracts.enabled).toBe(false);
  });

  it('an import never publishes on its own', async () => {
    if (!E2E_DB_ENABLED) return;
    const source = await companyWithConfig();
    const target = await newCompany();
    const file = await exportOf(source.companyId, 1);

    await importFile(target.companyId, file);
    await applyTemplate(target.companyId, 'retail');
    expect(await versionCount(target.companyId)).toBe(0);
    const config = unwrap<{ version: number; modules: Record<string, { label: string }> }>(
      (await authed(app, target.token).get('/api/v1/me/config').expect(200)).body,
    );
    expect(config.version).toBe(0);
    expect(config.modules.invoices.label).toBe(MODULE_REGISTRY.invoices.label);
  });

  it('an export holds no ids or company data, and counts the shop overrides it leaves out', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await newCompany();
    await addField(ctx.companyId, 'batch_note');
    await admin().put(`${tenant(ctx.companyId)}/draft/shops/${ctx.shopId}/modules/sales`).send({ enabled: false, config: {} }).expect(200);
    await publish(ctx.companyId, 0);

    const file = await exportOf(ctx.companyId, 1);
    expect(file.omittedShopOverrides).toBe(1);
    const text = JSON.stringify(file);
    expect(text).not.toMatch(UUID);
    const company = await prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
    expect(text).not.toContain(company.companyName);
    expect(text).not.toContain(company.companyCode);
  });

  it('a file replaces the company-wide draft but keeps stored values and shop overrides', async () => {
    if (!E2E_DB_ENABLED) return;
    const source = await companyWithConfig();
    const target = await newCompany();
    await addField(target.companyId, 'old_field');
    await setModule(target.companyId, 'returns', { enabled: false, config: {} });
    await admin().put(`${tenant(target.companyId)}/draft/shops/${target.shopId}/modules/sales`).send({ enabled: false, config: {} }).expect(200);

    await importFile(target.companyId, await exportOf(source.companyId, 1));

    const fields = await prisma.customFieldDefinition.findMany({ where: { companyId: target.companyId } });
    expect(fields.find((f) => f.fieldKey === 'old_field')?.archivedAt).not.toBeNull();
    expect(fields.find((f) => f.fieldKey === 'grade')?.archivedAt).toBeNull();
    const rows = await prisma.tenantModuleConfig.findMany({ where: { companyId: target.companyId } });
    expect(rows.find((r) => r.moduleKey === 'returns' && r.shopId === null)?.enabled).toBe(true);
    expect(rows.find((r) => r.moduleKey === 'sales' && r.shopId === target.shopId)?.enabled).toBe(false);
  });

  it('importing twice is safe, and bumps the revision so someone mid-edit gets a conflict', async () => {
    if (!E2E_DB_ENABLED) return;
    const source = await companyWithConfig();
    const target = await newCompany();
    const saved = unwrap<{ revision: number }>(
      (await setModule(target.companyId, 'invoices', { config: { label: 'Old' } })).body,
    );
    const file = await exportOf(source.companyId, 1);
    await importFile(target.companyId, file);
    await importFile(target.companyId, file);
    await admin()
      .put(`${tenant(target.companyId)}/draft/modules/invoices`)
      .send({ config: { label: 'Stale edit' }, revision: saved.revision })
      .expect(409);
    await publish(target.companyId, 0);
    expect((await snapshotOf(target.companyId, 1)).company.invoices.config).toMatchObject({ label: 'Billing Desk' });
  });

  it('a bad file is refused and writes nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const source = await companyWithConfig();
    const target = await newCompany();
    await setModule(target.companyId, 'returns', { enabled: false, config: {} });
    const good = JSON.parse(JSON.stringify(await exportOf(source.companyId, 1)));

    const bad: [string, unknown][] = [
      ['newer schema', { ...good, schemaVersion: 99 }],
      ['a company id', { ...good, companyId: randomUUID() }],
      ['unknown module', { ...good, modules: { ...good.modules, teleport: { enabled: true, config: {} } } }],
      ['broken dependency', { ...good, modules: { ...good.modules, products: { enabled: false, config: { mandatoryFields: [], hiddenFields: [] } } } }],
      ['not an export', { hello: 'world' }],
    ];
    for (const [name, file] of bad) {
      const res = await admin().post(`${tenant(target.companyId)}/draft/import`).send({ file });
      expect({ name, status: res.status }).toEqual({ name, status: 422 });
    }
    const rows = await prisma.tenantModuleConfig.findMany({ where: { companyId: target.companyId } });
    expect(rows.map((r) => r.moduleKey)).toEqual(['returns']);
    expect(await prisma.customFieldDefinition.count({ where: { companyId: target.companyId } })).toBe(0);
  });

  it('the request must name a file or a template, and the template must exist', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await newCompany();
    const post = (body: object) => admin().post(`${tenant(ctx.companyId)}/draft/import`).send(body);
    await post({}).expect(400);
    await post({ templateKey: 'retail', file: {} }).expect(400);
    await post({ templateKey: 'no-such-template' }).expect(404);
  });

  it('refuses to change a field type that stored values would no longer fit, and writes nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const source = await companyWithConfig();
    const target = await newCompany();
    await addField(target.companyId, 'grade', 'number');
    await prisma.product.update({ where: { id: target.productId }, data: { customFields: { grade: 7 } } });
    await setModule(target.companyId, 'returns', { enabled: false, config: {} });

    const res = await admin()
      .post(`${tenant(target.companyId)}/draft/import`)
      .send({ file: await exportOf(source.companyId, 1) })
      .expect(422);
    expect(JSON.stringify(res.body)).toContain('customFields.products.grade.fieldType');
    const field = await prisma.customFieldDefinition.findFirstOrThrow({ where: { companyId: target.companyId, fieldKey: 'grade' } });
    expect(field.fieldType).toBe('number');
    const rows = await prisma.tenantModuleConfig.findMany({ where: { companyId: target.companyId } });
    expect(rows.map((r) => r.moduleKey)).toEqual(['returns']);
  });

  for (const template of BUSINESS_TEMPLATES) {
    const key = template.key;
    it(`the ${key} template produces a publishable draft that takes effect`, async () => {
      if (!E2E_DB_ENABLED) return;
      const ctx: WorkflowContext = await newCompany();
      const imported = await applyTemplate(ctx.companyId, key);
      expect(imported.mode).toBe('merge');
      expect(imported.preview.issues).toEqual([]);
      await publish(ctx.companyId, 0);
      const snapshot = await snapshotOf(ctx.companyId, 1);
      for (const [moduleKey, mod] of Object.entries(template.configuration.modules)) {
        expect({ moduleKey, enabled: snapshot.company[moduleKey].enabled }).toEqual({ moduleKey, enabled: mod.enabled });
      }
    });
  }

  it('a template leaves other modules and existing custom fields alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await newCompany();
    await setModule(ctx.companyId, 'approvals', { config: { label: 'Sign-offs' } });
    await addField(ctx.companyId, 'keep_me');
    await applyTemplate(ctx.companyId, 'retail');
    await publish(ctx.companyId, 0);

    const snapshot = await snapshotOf(ctx.companyId, 1);
    expect(snapshot.company.approvals.config).toMatchObject({ label: 'Sign-offs' });
    expect(snapshot.company.rfqs.enabled).toBe(false);
    expect(snapshot.customFields?.products?.length).toBe(1);
  });

  it('a template warns about modules the plan does not include', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await newCompany();
    await prisma.company.update({ where: { id: ctx.companyId }, data: { subscriptionPlan: 'TRIAL' } });
    // The trial has Starter's features, so a template no longer switches on anything it does not include;
    // what the import reports as plan-locked is whatever the plan really lacks.
    const imported = await applyTemplate(ctx.companyId, 'manufacturing');
    const expected = Object.entries(BUSINESS_TEMPLATES.find((t) => t.key === 'manufacturing')!.configuration.modules)
      .filter(([moduleKey, mod]) => {
        const gate = MODULE_REGISTRY[moduleKey as ModuleKey].planGate;
        return mod.enabled && gate !== null && !planAllowsFeature('TRIAL', gate);
      })
      .map(([moduleKey]) => moduleKey);
    expect(expected).toEqual([]);
    expect(imported.planLocked).toEqual(expected);
  });

  it('lists the templates', async () => {
    if (!E2E_DB_ENABLED) return;
    const list = unwrap<{ key: string; label: string; modules: object }[]>(
      (await admin().get('/api/v1/platform/templates').expect(200)).body,
    );
    expect(list.map((t) => t.key).sort()).toEqual(['electronics', 'fashion', 'grocery', 'guest-house', 'manufacturing', 'pharmacy', 'restaurant', 'retail', 'supermarket', 'wholesale']);
    expect(list.find((t) => t.key === 'retail')?.label).toBe('Retail & POS');
  });

  it('exports and imports are recorded in the audit log', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await companyWithConfig();
    await exportOf(ctx.companyId, 1);
    await applyTemplate(ctx.companyId, 'retail');
    const logs = await prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityType: { in: ['ConfigVersion', 'TenantModuleConfig'] } } });
    const text = JSON.stringify(logs);
    expect(text).toContain('platform_config_export');
    expect(text).toContain('platform_config_import');
    expect(text).toContain('retail');
  });

  it('is for platform admins only', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await companyWithConfig();
    const owner = authed(app, ctx.token);
    await owner.get(`${tenant(ctx.companyId)}/versions/1/export`).expect(403);
    await owner.post(`${tenant(ctx.companyId)}/draft/import`).send({ templateKey: 'retail' }).expect(403);
    await owner.get('/api/v1/platform/templates').expect(403);
  });

  it('answers 404 for a version or company that does not exist', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await newCompany();
    await admin().get(`${tenant(ctx.companyId)}/versions/9/export`).expect(404);
    await admin().post(`${tenant(randomUUID())}/draft/import`).send({ templateKey: 'retail' }).expect(404);
  });
});
