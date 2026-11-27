import type { INestApplication } from '@nestjs/common';
import { ImportStatus, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';

/**
 * E21 onboarding end to end: a brand-new tenant goes from an empty account to
 * live through the checklist, the business profile, a previewed and published
 * industry template, an import, explicit skips and the go-live verification.
 */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;

type Task = { key: string; status: string; satisfied: boolean; blockedBy: string[]; completedBy: string | null };
type Status = { status: string; progress: number; revision: number; tasks: Task[]; profileComplete: boolean };

const PROFILE = {
  businessName: 'Fresh Basket Grocers',
  industry: 'Grocery',
  businessType: 'Kirana store',
  country: 'India',
  state: 'Karnataka',
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  locale: 'en-IN',
  address: { line1: '4 Lake View Road', city: 'Bengaluru', postalCode: '560001' },
  contact: { name: 'Meera N', email: 'meera@example.com', phone: '+91 98000 00002' },
  financialYearStartMonth: 4,
  tax: { regime: 'GST', registrationNumber: '', pricesIncludeTax: true, defaultRate: 5 },
  operations: { costingMethod: 'FIFO', units: ['KG', 'PKT'], paymentMethods: ['Cash', 'UPI'] },
};

describeDb('Tenant onboarding (e2e)', () => {
  jest.setTimeout(180_000);
  let app: INestApplication;
  let prisma: PrismaService;
  let api: ReturnType<typeof authed>;
  let companyId: string;
  let shopId: string;
  let userId: string;

  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const asTenant = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  const status = async () => unwrap<Status>((await api.get('/api/v1/onboarding').expect(200)).body);
  const task = (s: Status, key: string) => s.tasks.find((t) => t.key === key)!;

  beforeAll(async () => {
    app = await createE2eApp();
    await app.init();
    prisma = app.get(PrismaService);
    const suffix = uniqueCode('ONB') + Math.random().toString(36).slice(2, 5).toUpperCase();
    const owner = await sys(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } }));
    const email = `onb-${suffix.toLowerCase()}@e2e.local`;
    const created = await sys(() =>
      prisma.$transaction(async (tx) => {
        const company = await tx.company.create({ data: { companyCode: `CO-${suffix}`, companyName: 'Unnamed', subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE, subscriptionEndsAt: new Date(Date.now() + 365 * 86_400_000) } });
        const shop = await tx.shop.create({ data: { shopNumber: `S-${suffix}`.slice(0, 20), shopName: 'Main store', address: 'x', contactPerson: 'x', mobile: '+919800000003', email: `s-${suffix.toLowerCase()}@e2e.local`, companyId: company.id } });
        await tx.user.create({ data: { name: 'Owner', email, passwordHash: await bcrypt.hash('E2eOwner@123', 4), roleId: owner.id, shopId: shop.id } });
        return { company, shop };
      }),
    );
    companyId = created.company.id;
    shopId = created.shop.id;
    const session = await login(app, email, 'E2eOwner@123');
    userId = session.user.id;
    api = authed(app, session.accessToken);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('starts with a persistent checklist derived from the data', async () => {
    const s = await status();
    expect(s.status).toBe('IN_PROGRESS');
    expect(s.tasks).toHaveLength(12);
    expect(task(s, 'business_profile').status).toBe('PENDING');
    // The tenant already has a store, so that task is detected as done.
    expect(task(s, 'locations').status).toBe('COMPLETED');
    expect(task(s, 'import_opening_stock').blockedBy).toEqual(expect.arrayContaining(['import_products']));
    expect(await asTenant(() => prisma.tenantOnboardingTask.count({ where: { companyId } }))).toBe(12);
  });

  it('validates and saves the business profile, applying it to the company and regional settings', async () => {
    const bad = await api.put('/api/v1/onboarding/profile').send({ profile: { ...PROFILE, contact: { ...PROFILE.contact, email: 'nope' } }, revision: 0 });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('INVALID_BUSINESS_PROFILE');

    const saved = await api.put('/api/v1/onboarding/profile').send({ profile: PROFILE, revision: 0 });
    expect(saved.status).toBe(200);
    const s = unwrap<Status & { costingMethodApplied: { applied: string[] } }>(saved.body);
    expect(s.profileComplete).toBe(true);
    expect(task(s, 'business_profile')).toMatchObject({ status: 'COMPLETED', completedBy: userId });
    expect(task(s, 'regional_settings').status).toBe('COMPLETED');
    expect(s.costingMethodApplied.applied).toHaveLength(1);

    const company = await asTenant(() => prisma.company.findUniqueOrThrow({ where: { id: companyId } }));
    expect(company.companyName).toBe('Fresh Basket Grocers');
    expect(await asTenant(() => prisma.shop.findUniqueOrThrow({ where: { id: shopId } }))).toMatchObject({ costingMethod: 'FIFO' });
    // "Do your prices include tax?" becomes the setting new documents price by (MRP pricing).
    const pricing = () => asTenant(() => prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'tax.pricesIncludeTax' } } }));
    expect((await pricing())?.value).toBe('true');

    // A second user editing from a stale copy gets a conflict, not a silent overwrite.
    const stale = await api.put('/api/v1/onboarding/profile').send({ profile: { ...PROFILE, businessName: 'Other' }, revision: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('ONBOARDING_REVISION_CONFLICT');

    // Answering "No" later switches it off.
    const exclusive = await api.put('/api/v1/onboarding/profile').send({ profile: { ...PROFILE, tax: { ...PROFILE.tax, pricesIncludeTax: false } }, revision: s.revision });
    expect(exclusive.status).toBe(200);
    expect((await pricing())?.value).toBe('false');
  });

  it('cannot complete onboarding while requirements are unmet', async () => {
    const res = await api.post('/api/v1/onboarding/complete');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ONBOARDING_REQUIREMENTS_NOT_MET');
    const failed = (res.body.error.details.checks as { key: string }[]).map((c) => c.key);
    expect(failed).toEqual(expect.arrayContaining(['config_published', 'import_products']));
  });

  it('previews and installs a template into drafts without publishing it', async () => {
    const gallery = unwrap<{ templates: { key: string; version: number; supportedModules: unknown[]; catalog: { units: string[] } | null }[] }>((await api.get('/api/v1/onboarding/templates').expect(200)).body);
    expect(gallery.templates.map((t) => t.key)).toEqual(expect.arrayContaining(['retail', 'supermarket', 'grocery', 'electronics', 'fashion', 'pharmacy', 'wholesale', 'restaurant', 'manufacturing']));
    const grocery = gallery.templates.find((t) => t.key === 'grocery')!;
    expect(grocery.catalog?.units).toContain('KG');

    const preview = unwrap<{ baseVersion: number; changes: unknown[]; conflicts: unknown[]; numbering: { docType: string; willApply: boolean }[] }>((await api.get('/api/v1/onboarding/templates/grocery/preview').expect(200)).body);
    expect(preview.baseVersion).toBe(0);
    expect(preview.changes.length).toBeGreaterThan(0);
    expect(preview.conflicts).toEqual([]);

    const wrongVersion = await api.post('/api/v1/onboarding/templates/grocery/install').send({ templateVersion: grocery.version + 1, expectedBaseVersion: 0 });
    expect(wrongVersion.status).toBe(409);
    expect(wrongVersion.body.error.code).toBe('TEMPLATE_VERSION_CONFLICT');

    const staleBase = await api.post('/api/v1/onboarding/templates/grocery/install').send({ templateVersion: grocery.version, expectedBaseVersion: 7 });
    expect(staleBase.status).toBe(409);

    const installed = await api.post('/api/v1/onboarding/templates/grocery/install').send({ templateVersion: grocery.version, expectedBaseVersion: 0 });
    expect(installed.status).toBe(201);
    // Drafts only: nothing is live yet.
    expect(await asTenant(() => prisma.configVersion.count({ where: { companyId } }))).toBe(0);
    expect(task(await status(), 'industry_template').status).toBe('PENDING');
  });

  it('never silently overwrites a setting the tenant changed: a conflict needs confirmation', async () => {
    const config = unwrap<{ modules: { key: string; draft: { revision: number } | null }[] }>((await api.get('/api/v1/onboarding/config').expect(200)).body);
    const warehouse = config.modules.find((m) => m.key === 'warehouse')!;
    await api.put('/api/v1/onboarding/config/modules/warehouse').send({ enabled: true, revision: warehouse.draft?.revision }).expect(200);
    const preview = unwrap<{ conflicts: { moduleKey: string }[] }>((await api.get('/api/v1/onboarding/templates/grocery/preview').expect(200)).body);
    expect(preview.conflicts.map((c) => c.moduleKey)).toContain('warehouse');
    const refused = await api.post('/api/v1/onboarding/templates/grocery/install').send({ templateVersion: 1, expectedBaseVersion: 0 });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('TEMPLATE_OVERWRITE_CONFIRMATION_REQUIRED');
    await api.post('/api/v1/onboarding/templates/grocery/install').send({ templateVersion: 1, expectedBaseVersion: 0, confirmOverwrite: true }).expect(201);
    const installs = await asTenant(() => prisma.tenantTemplateInstallation.findMany({ where: { companyId }, orderBy: { installedAt: 'asc' } }));
    expect(installs.map((i) => i.status)).toEqual(['SUPERSEDED', 'DRAFTED']);
  });

  it('publishes explicitly, applying numbering only on request, and records the template as installed', async () => {
    const published = await api.post('/api/v1/onboarding/config/publish').send({ expectedBaseVersion: 0, applyNumbering: true });
    expect(published.status).toBe(201);
    const body = unwrap<{ version: number; templatesPublished: string[]; numbering: { applied: string[] } }>(published.body);
    expect(body.version).toBe(1);
    expect(body.templatesPublished).toEqual(['grocery']);
    expect(body.numbering.applied).toEqual(expect.arrayContaining(['INV']));
    const s = await status();
    expect(task(s, 'industry_template').status).toBe('COMPLETED');
    expect(task(s, 'business_modules').status).toBe('COMPLETED');
    const again = await api.post('/api/v1/onboarding/templates/grocery/install').send({ templateVersion: 1, expectedBaseVersion: 1 });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('TEMPLATE_ALREADY_INSTALLED');
    const audits = await asTenant(() => prisma.auditLog.findMany({ where: { companyId, action: { in: ['TEMPLATE_INSTALLED', 'TEMPLATE_PUBLISHED'] } } }));
    expect(audits.every((x) => x.userId === userId)).toBe(true);
  });

  it('does not mark an import task complete on upload, only when the import completes', async () => {
    const file = Buffer.from('SKU,Name,Category,Unit,Purchase Price,Selling Price\nRICE-1,Rice,Grains & pulses,KG,40,52\n');
    const res = await api.post('/api/v1/imports').set('Idempotency-Key', `onb-${Date.now()}`).field('domain', 'PRODUCTS').attach('file', file, { filename: 'p.csv', contentType: 'text/csv' });
    expect(res.status).toBe(201);
    const uploaded = unwrap<{ id: string; mapping: Record<string, number | null> }>(res.body);
    expect(task(await status(), 'import_products').status).toBe('PENDING');
    await api.put(`/api/v1/imports/${uploaded.id}/mapping`).send({ mapping: uploaded.mapping }).expect(200);
    const wait = async (want: ImportStatus[]) => {
      for (let i = 0; i < 200; i++) {
        const j = unwrap<{ status: ImportStatus }>((await api.get(`/api/v1/imports/${uploaded.id}`)).body);
        if (want.includes(j.status)) return j;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error('timeout');
    };
    await wait([ImportStatus.READY_TO_IMPORT]);
    expect(task(await status(), 'import_products').status).toBe('PENDING');
    await api.post(`/api/v1/imports/${uploaded.id}/confirm`).send({}).expect(200);
    await wait([ImportStatus.COMPLETED]);
    expect(task(await status(), 'import_products')).toMatchObject({ status: 'COMPLETED', completedBy: userId });
  });

  it('allows skipping optional imports with a reason, but not required tasks', async () => {
    const notSkippable = await api.post('/api/v1/onboarding/tasks/locations/skip').send({ reason: 'not needed' });
    expect(notSkippable.status).toBe(400);
    for (const key of ['import_suppliers', 'import_customers', 'import_opening_stock', 'import_opening_balances']) {
      await api.post(`/api/v1/onboarding/tasks/${key}/skip`).send({ reason: 'Will enter by hand' }).expect(200);
    }
    const s = await status();
    expect(task(s, 'import_suppliers')).toMatchObject({ status: 'SKIPPED', satisfied: true });
    expect(task(s, 'verify_migration').blockedBy).toEqual([]);
  });

  it('verifies and completes onboarding, recording who completed it', async () => {
    const checks = unwrap<{ passed: boolean; checks: { key: string; status: string }[] }>((await api.post('/api/v1/onboarding/verify').expect(200)).body);
    expect(checks.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(checks.passed).toBe(true);
    const done = unwrap<Status & { completedBy: string }>((await api.post('/api/v1/onboarding/complete').expect(200)).body);
    expect(done.status).toBe('COMPLETED');
    expect(done.progress).toBe(100);
    expect(done.completedBy).toBe(userId);
    expect(await asTenant(() => prisma.auditLog.count({ where: { companyId, action: 'ONBOARDING_COMPLETED', userId } }))).toBe(1);
  });

  it("keeps each tenant's onboarding to itself", async () => {
    const other = await sys(() => prisma.tenantOnboarding.count({ where: { companyId } }));
    expect(other).toBe(1);
    const otherTenant = await TenantContext.run({ companyId: '00000000-0000-4000-8000-000000000000', inRLSTx: false, systemAccess: false }, async () => await prisma.tenantOnboarding.count({ where: { companyId } }));
    expect(otherTenant).toBe(0);
  });
});
