import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { MeConfigResponse } from '../src/modules/me-config/me-config.service';
import example from '../src/modules/extensions/examples/pharma-cold-chain.extension.json';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/**
 * Declarative tenant extensions (#196), end to end against Postgres: lifecycle,
 * permissions, tenant isolation, RLS, and that ledgers and configuration
 * publishing are never touched or bypassed.
 */
const PASSWORD = 'E2eExtensions@123';
const BASE = '/api/v1/settings/extensions';
const EXT = 'pharma-cold-chain';
const RECORDS = `/api/v1/extensions/${EXT}/entities/temperature_log/records`;

type Tenant = { companyId: string; shopId: string; users: Record<'owner' | 'viewer' | 'staff' | 'sales', { id: string; email: string }> };
type ErrorBody = { error: { code: string; message: string; details?: { errors?: { code: string; path: string; message: string }[]; blockers?: { code: string }[] } } };

const manifest = (over: (m: Record<string, any>) => void = () => undefined) => {
  const m = JSON.parse(JSON.stringify(example)) as Record<string, any>;
  over(m);
  return m;
};

const reading = (over: Record<string, unknown> = {}) => ({
  location_code: 'CR-01',
  reading_date: '2026-11-13',
  shift: 'morning',
  temperature_c: 5.2,
  ...over,
});

describe('Tenant extensions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: Tenant;
  let b: Tenant;
  const tokens = new Map<string, string>();
  const created: string[] = [];

  const createTenant = async (): Promise<Tenant> => {
    const tag = randomUUID().slice(0, 8);
    const company = await prisma.company.create({
      data: {
        companyCode: `EX-${tag}`.toUpperCase(),
        companyName: `Extensions ${tag}`,
        subscriptionPlan: SubscriptionPlan.PLUS,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        billingCycle: BillingCycle.YEARLY,
        subscriptionEndsAt: new Date(Date.now() + 300 * 24 * 3600 * 1000),
      },
    });
    created.push(company.id);
    const shop = await prisma.shop.create({
      data: {
        companyId: company.id,
        shopNumber: `EX-${tag}`.toUpperCase(),
        shopName: `Extensions shop ${tag}`,
        address: 'n/a',
        contactPerson: 'n/a',
        mobile: '0000000000',
        email: `ext-shop-${tag}@e2e.local`,
      },
    });
    const user = async (role: RoleName) => {
      const roleRow = await prisma.role.findFirstOrThrow({ where: { name: role } });
      const email = `ext-${role.toLowerCase()}-${tag}@e2e.local`;
      const row = await prisma.user.create({
        data: { name: `${role} ${tag}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: roleRow.id, shopId: shop.id },
      });
      return { id: row.id, email };
    };
    return {
      companyId: company.id,
      shopId: shop.id,
      users: {
        owner: await user(RoleName.OWNER),
        viewer: await user(RoleName.VIEWER),
        staff: await user(RoleName.WAREHOUSE_STAFF),
        sales: await user(RoleName.SALES),
      },
    };
  };

  const as = async (user: { email: string }) => {
    if (!tokens.has(user.email)) tokens.set(user.email, (await login(app, user.email, PASSWORD)).accessToken);
    return authed(app, tokens.get(user.email)!);
  };
  const asTenant = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  const errorOf = (res: { body: unknown }) => (res.body as ErrorBody).error;
  const sidebarPaths = async (user: { email: string }) => {
    const res = await (await as(user)).get('/api/v1/me/config').expect(200);
    return unwrap<MeConfigResponse>(res.body).sidebar.flatMap((s) => s.children.map((c) => c.path));
  };
  const ledgerCounts = (companyId: string) =>
    asTenant(companyId, async () => ({
      stockLedger: await prisma.stockLedger.count(),
      invoices: await prisma.invoiceHeader.count(),
      receipts: await prisma.paymentReceipt.count(),
      supplierPayments: await prisma.supplierPayment.count(),
    }));
  const configCounts = (companyId: string) =>
    asTenant(companyId, async () => ({
      versions: await prisma.configVersion.count({ where: { companyId } }),
      drafts: await prisma.tenantModuleConfig.count({ where: { companyId } }),
      customFields: await prisma.customFieldDefinition.count({ where: { companyId } }),
    }));

  let ledgerBefore: Awaited<ReturnType<typeof ledgerCounts>>;
  let configBefore: Awaited<ReturnType<typeof configCounts>>;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    a = await createTenant();
    b = await createTenant();
    ledgerBefore = await ledgerCounts(a.companyId);
    configBefore = await configCounts(a.companyId);
  });

  afterAll(async () => {
    if (!app) return;
    // Companies cascade to every extension table (the history triggers allow the cascade).
    try {
      await deleteTestCompanies(prisma, created);
    } finally {
      await app.close();
    }
  });

  describe('validation preview', () => {
    it('reports a valid manifest without installing anything', async () => {
      if (!E2E_DB_ENABLED) return;
      const res = await (await as(a.users.owner)).post(`${BASE}/validate`).send({ manifest: manifest() }).expect(200);
      const report = unwrap<{ valid: boolean; operation: string; errors: unknown[]; compatibility: { check: string; status: string }[] }>(res.body);
      expect(report).toMatchObject({ valid: true, operation: 'install', errors: [] });
      expect(report.compatibility.map((c) => c.check)).toEqual(
        expect.arrayContaining(['manifestSchema', 'appVersion', 'configSchema', 'moduleRegistry', 'capabilities', 'requiredModules']),
      );
      expect(await asTenant(a.companyId, () => prisma.tenantExtension.count())).toBe(0);
    });

    it('lists every problem with its location and code', async () => {
      if (!E2E_DB_ENABLED) return;
      const bad = manifest((m) => {
        m.capabilities.push('payments');
        m.screens[2].actions.push({ key: 'post', label: 'Post stock', action: 'stock.adjust' });
      });
      const res = await (await as(a.users.owner)).post(`${BASE}/validate`).send({ manifest: bad }).expect(200);
      const report = unwrap<{ valid: boolean; errors: { code: string; path: string }[] }>(res.body);
      expect(report.valid).toBe(false);
      expect(report.errors.map((e) => [e.code, e.path])).toEqual(
        expect.arrayContaining([
          ['UNSUPPORTED_CAPABILITY', 'capabilities[7]'],
          ['UNSUPPORTED_ACTION', 'screens[2].actions[4].action'],
        ]),
      );
    });
  });

  describe('authorization', () => {
    it('only owners and admins manage extensions', async () => {
      if (!E2E_DB_ENABLED) return;
      for (const user of [a.users.viewer, a.users.staff, a.users.sales]) {
        const api = await as(user);
        await api.get(BASE).expect(403);
        await api.post(BASE).send({ manifest: manifest() }).expect(403);
        await api.post(`${BASE}/validate`).send({ manifest: manifest() }).expect(403);
      }
    });
  });

  describe('lifecycle', () => {
    it('installs atomically, reserving identifiers and recording who did it', async () => {
      if (!E2E_DB_ENABLED) return;
      const res = await (await as(a.users.owner)).post(BASE).send({ manifest: manifest() }).expect(201);
      expect(unwrap<{ status: string; version: string }>(res.body)).toMatchObject({ status: 'INSTALLED', version: '1.0.0', extensionId: EXT });

      const entries = await asTenant(a.companyId, () => prisma.extensionRegistryEntry.findMany({ where: { companyId: a.companyId } }));
      expect(entries.map((e) => `${e.kind}:${e.key}`)).toEqual(expect.arrayContaining(['ENTITY:temperature_log', 'MENU:operations:temperature log', 'PERMISSION:cold_chain.read']));
      const [event] = await asTenant(a.companyId, () => prisma.extensionAuditEvent.findMany({ where: { extensionId: EXT } }));
      expect(event).toMatchObject({ operation: 'INSTALL', outcome: 'SUCCEEDED', actorId: a.users.owner.id, extensionVersion: '1.0.0', newStatus: 'INSTALLED', companyId: a.companyId });
      const mirrored = await asTenant(a.companyId, () => prisma.auditLog.findFirst({ where: { companyId: a.companyId, entityType: 'TenantExtension', reason: 'extension.install.succeeded' } }));
      expect(mirrored?.userId).toBe(a.users.owner.id);
    });

    it('is installed but not live until enabled', async () => {
      if (!E2E_DB_ENABLED) return;
      expect(await sidebarPaths(a.users.owner)).not.toContain(`/extensions/${EXT}/temperature-logs`);
      const res = await (await as(a.users.owner)).get(RECORDS).expect(403);
      expect(errorOf(res).code).toBe('EXTENSION_UNAVAILABLE');
    });

    it('refuses a duplicate installation and records the refusal', async () => {
      if (!E2E_DB_ENABLED) return;
      const res = await (await as(a.users.owner)).post(BASE).send({ manifest: manifest() }).expect(422);
      expect(errorOf(res).details?.errors?.map((e) => e.code)).toEqual(['ALREADY_INSTALLED']);
      const rejected = await asTenant(a.companyId, () => prisma.extensionAuditEvent.findFirst({ where: { extensionId: EXT, outcome: 'REJECTED', operation: 'INSTALL' } }));
      expect(rejected?.actorId).toBe(a.users.owner.id);
    });

    it('refuses another extension that collides with registered identifiers', async () => {
      if (!E2E_DB_ENABLED) return;
      const other = manifest((m) => {
        m.id = 'vaccine-store';
        m.permissions[0].key = 'vaccine.read';
        m.entities[0].readPermission = 'vaccine.read';
        m.menus[0].permission = 'vaccine.read';
      });
      const res = await (await as(a.users.owner)).post(BASE).send({ manifest: other }).expect(422);
      const codes = errorOf(res).details?.errors?.map((e) => e.code) ?? [];
      expect(codes).toEqual(expect.arrayContaining(['ENTITY_COLLISION', 'FIELD_COLLISION', 'MENU_COLLISION', 'PERMISSION_COLLISION', 'WORKFLOW_COLLISION']));
      expect(await asTenant(a.companyId, () => prisma.tenantExtension.count({ where: { extensionId: 'vaccine-store' } }))).toBe(0);
    });

    it('enables, adding the menu only for users holding its permissions', async () => {
      if (!E2E_DB_ENABLED) return;
      const res = await (await as(a.users.owner)).post(`${BASE}/${EXT}/enable`).expect(200);
      expect(unwrap<{ status: string }>(res.body).status).toBe('ENABLED');
      const path = `/extensions/${EXT}/temperature-logs`;
      expect(await sidebarPaths(a.users.owner)).toContain(path);
      expect(await sidebarPaths(a.users.viewer)).toContain(path);
      expect(await sidebarPaths(a.users.sales)).not.toContain(path);
    });

    it('serves screens with only the actions the user may run', async () => {
      if (!E2E_DB_ENABLED) return;
      const screenOf = async (user: { email: string }) =>
        unwrap<{ screen: { actions: { key: string }[] }; canWrite: boolean }>((await (await as(user)).get(`/api/v1/extensions/${EXT}/screens/temperature-log-detail`).expect(200)).body);
      expect((await screenOf(a.users.owner)).screen.actions.map((x) => x.key)).toEqual(['edit', 'flag', 'review', 'delete']);
      expect((await screenOf(a.users.staff)).screen.actions.map((x) => x.key)).toEqual(['edit', 'flag', 'delete']);
      expect(await screenOf(a.users.viewer)).toMatchObject({ canWrite: false, screen: { actions: [] } });
      await (await as(a.users.sales)).get(`/api/v1/extensions/${EXT}/screens/temperature-logs`).expect(403);
    });
  });

  describe('records and workflow', () => {
    let recordId: string;
    let revision: number;

    it('creates records validated against the declared fields', async () => {
      if (!E2E_DB_ENABLED) return;
      const staff = await as(a.users.staff);
      const invalid = await staff.post(RECORDS).send({ data: reading({ temperature_c: 99, shift: 'evening', batch: 'x' }) }).expect(422);
      expect(errorOf(invalid).code).toBe('EXTENSION_RECORD_INVALID');
      expect([...new Set((errorOf(invalid).details as unknown as { path: string }[]).map((d) => d.path))].sort()).toEqual(['data.batch', 'data.shift', 'data.temperature_c']);

      const res = await staff.post(RECORDS).send({ data: reading({ humidity_pct: 41 }) }).expect(201);
      const record = unwrap<{ id: string; state: string; revision: number; data: Record<string, unknown> }>(res.body);
      expect(record).toMatchObject({ state: 'RECORDED', revision: 1, data: { within_range: true, temperature_c: 5.2 } });
      recordId = record.id;
      revision = record.revision;
    });

    it('never lets the manifest widen a role: viewers read, but cannot write', async () => {
      if (!E2E_DB_ENABLED) return;
      const viewer = await as(a.users.viewer);
      await viewer.get(RECORDS).expect(200);
      await viewer.post(RECORDS).send({ data: reading() }).expect(403);
      await viewer.put(`${RECORDS}/${recordId}`).send({ data: { remarks: 'x' }, revision }).expect(403);
      await (await as(a.users.sales)).get(RECORDS).expect(403);
    });

    it('updates with optimistic concurrency', async () => {
      if (!E2E_DB_ENABLED) return;
      const staff = await as(a.users.staff);
      const res = await staff.put(`${RECORDS}/${recordId}`).send({ data: { remarks: 'Door left open 2 min' }, revision }).expect(200);
      expect(unwrap<{ revision: number }>(res.body).revision).toBe(2);
      const stale = await staff.put(`${RECORDS}/${recordId}`).send({ data: { remarks: 'stale' }, revision }).expect(409);
      expect(errorOf(stale).code).toBe('EXTENSION_RECORD_CONFLICT');
      revision = 2;
    });

    it('runs declared transitions only, with their permissions', async () => {
      if (!E2E_DB_ENABLED) return;
      const staff = await as(a.users.staff);
      await staff.post(`${RECORDS}/${recordId}/transitions`).send({ transition: 'review', revision }).expect(403);
      await staff.post(`${RECORDS}/${recordId}/transitions`).send({ transition: 'teleport', revision }).expect(404);
      const flagged = await staff.post(`${RECORDS}/${recordId}/transitions`).send({ transition: 'flag_excursion', revision }).expect(200);
      expect(unwrap<{ state: string; revision: number }>(flagged.body)).toMatchObject({ state: 'EXCURSION', revision: 3 });
      const again = await staff.post(`${RECORDS}/${recordId}/transitions`).send({ transition: 'flag_excursion', revision: 3 }).expect(409);
      expect(errorOf(again).code).toBe('EXTENSION_INVALID_TRANSITION');
      const reviewed = await (await as(a.users.owner)).post(`${RECORDS}/${recordId}/transitions`).send({ transition: 'review', revision: 3 }).expect(200);
      expect(unwrap<{ state: string }>(reviewed.body).state).toBe('REVIEWED');
      revision = 4;
    });
  });

  describe('upgrade and rollback', () => {
    const v110 = () =>
      manifest((m) => {
        m.version = '1.1.0';
        m.entities[0].fields.push({ key: 'probe_id', label: 'Probe', type: 'text', validation: { maxLength: 20 } });
        m.screens[1].fields.push('probe_id');
      });

    it('upgrades safely and keeps the previous version', async () => {
      if (!E2E_DB_ENABLED) return;
      const owner = await as(a.users.owner);
      const res = await owner.post(`${BASE}/${EXT}/upgrade`).send({ manifest: v110() }).expect(200);
      expect(unwrap<{ version: string; status: string }>(res.body)).toMatchObject({ version: '1.1.0', status: 'ENABLED' });
      const detail = unwrap<{ versions: { version: string; active: boolean }[] }>((await owner.get(`${BASE}/${EXT}`).expect(200)).body);
      expect(detail.versions.map((v) => [v.version, v.active]).sort()).toEqual([['1.0.0', false], ['1.1.0', true]]);
      const event = await asTenant(a.companyId, () => prisma.extensionAuditEvent.findFirst({ where: { extensionId: EXT, operation: 'UPGRADE', outcome: 'SUCCEEDED' } }));
      expect(event).toMatchObject({ extensionVersion: '1.1.0', referenceVersion: '1.0.0', actorId: a.users.owner.id });
    });

    it('rejects an upgrade that would orphan data and leaves the installed version untouched', async () => {
      if (!E2E_DB_ENABLED) return;
      const owner = await as(a.users.owner);
      const entriesBefore = await asTenant(a.companyId, () => prisma.extensionRegistryEntry.findMany({ where: { companyId: a.companyId }, orderBy: { key: 'asc' } }));
      const unsafe = manifest((m) => {
        m.version = '2.0.0';
        m.entities[0].fields = m.entities[0].fields.filter((f: { key: string }) => f.key !== 'humidity_pct');
        for (const screen of m.screens.slice(1)) screen.fields = screen.fields.filter((f: string) => f !== 'humidity_pct');
      });
      const res = await owner.post(`${BASE}/${EXT}/upgrade`).send({ manifest: unsafe }).expect(422);
      expect(errorOf(res).details?.errors?.map((e) => e.code)).toEqual(['UNSAFE_UPGRADE']);
      expect(errorOf(res).message).toContain('1.1.0 stays active');

      const incompatible = manifest((m) => {
        m.version = '3.0.0';
        m.compatibility.configSchemaVersions = [99];
      });
      const res2 = await owner.post(`${BASE}/${EXT}/upgrade`).send({ manifest: incompatible }).expect(422);
      expect(errorOf(res2).details?.errors?.map((e) => e.code)).toEqual(['CONFIG_SCHEMA_INCOMPATIBLE']);

      const after = unwrap<{ version: string; status: string }>((await owner.get(`${BASE}/${EXT}`).expect(200)).body);
      expect(after).toMatchObject({ version: '1.1.0', status: 'ENABLED' });
      const entriesAfter = await asTenant(a.companyId, () => prisma.extensionRegistryEntry.findMany({ where: { companyId: a.companyId }, orderBy: { key: 'asc' } }));
      expect(entriesAfter.map((e) => e.id)).toEqual(entriesBefore.map((e) => e.id));
      expect(await asTenant(a.companyId, () => prisma.extensionManifestVersion.count({ where: { version: { in: ['2.0.0', '3.0.0'] } } }))).toBe(0);
      await (await as(a.users.staff)).get(RECORDS).expect(200);
    });

    it('rolls back to a stored version through the same checks', async () => {
      if (!E2E_DB_ENABLED) return;
      const owner = await as(a.users.owner);
      const res = await owner.post(`${BASE}/${EXT}/rollback`).send({ version: '1.0.0' }).expect(200);
      expect(unwrap<{ version: string }>(res.body).version).toBe('1.0.0');
      await owner.post(`${BASE}/${EXT}/rollback`).send({ version: '9.9.9' }).expect(404);
      await owner.post(`${BASE}/${EXT}/upgrade`).send({ manifest: v110() }).expect(200);
    });
  });

  describe('tenant isolation and RLS', () => {
    it("hides one tenant's extensions from another, over HTTP", async () => {
      if (!E2E_DB_ENABLED) return;
      const other = await as(b.users.owner);
      expect(unwrap<unknown[]>((await other.get(BASE).expect(200)).body)).toEqual([]);
      await other.get(`${BASE}/${EXT}`).expect(404);
      await other.post(`${BASE}/${EXT}/disable`).expect(404);
      await other.post(`${BASE}/${EXT}/upgrade`).send({ manifest: manifest((m) => (m.version = '5.0.0')) }).expect(404);
      await other.post(`${BASE}/${EXT}/uninstall`).expect(404);
      expect(unwrap<unknown[]>((await other.get(`${BASE}/audit`).expect(200)).body)).toEqual([]);
      const res = await other.get(RECORDS).expect(403);
      expect(errorOf(res).code).toBe('EXTENSION_UNAVAILABLE');
      expect(await sidebarPaths(b.users.owner)).not.toContain(`/extensions/${EXT}/temperature-logs`);
      // A is untouched.
      expect(unwrap<{ status: string }>((await (await as(a.users.owner)).get(`${BASE}/${EXT}`).expect(200)).body).status).toBe('ENABLED');
    });

    it('lets each tenant install the same extension independently', async () => {
      if (!E2E_DB_ENABLED) return;
      const other = await as(b.users.owner);
      await other.post(BASE).send({ manifest: manifest() }).expect(201);
      await other.post(`${BASE}/${EXT}/enable`).expect(200);
      const list = unwrap<{ items: unknown[] }>((await other.get(RECORDS).expect(200)).body);
      expect(list.items).toEqual([]);
      await other.post(`${BASE}/${EXT}/disable`).expect(200);
      expect(unwrap<{ status: string }>((await (await as(a.users.owner)).get(`${BASE}/${EXT}`).expect(200)).body).status).toBe('ENABLED');
    });

    it("enforces RLS on every extension table, whatever the query asks for", async () => {
      if (!E2E_DB_ENABLED) return;
      const seen = await asTenant(b.companyId, async () => ({
        extensions: await prisma.tenantExtension.count({ where: { companyId: a.companyId } }),
        versions: await prisma.extensionManifestVersion.count({ where: { companyId: a.companyId } }),
        entries: await prisma.extensionRegistryEntry.count({ where: { companyId: a.companyId } }),
        records: await prisma.extensionRecord.count({ where: { companyId: a.companyId } }),
        audit: await prisma.extensionAuditEvent.count({ where: { companyId: a.companyId } }),
      }));
      expect(seen).toEqual({ extensions: 0, versions: 0, entries: 0, records: 0, audit: 0 });

      const aExtension = await asTenant(a.companyId, () => prisma.tenantExtension.findFirstOrThrow({ where: { extensionId: EXT } }));
      await expect(
        asTenant(b.companyId, () =>
          prisma.extensionRecord.create({
            data: { companyId: a.companyId, tenantExtensionId: aExtension.id, entityKey: 'temperature_log', data: {}, createdBy: b.users.owner.id, updatedBy: b.users.owner.id },
          }),
        ),
      ).rejects.toThrow();
      const updated = await asTenant(b.companyId, () => prisma.tenantExtension.updateMany({ where: { id: aExtension.id }, data: { status: 'DISABLED' } }));
      expect(updated.count).toBe(0);
    });

    it('keeps version history and audit events immutable', async () => {
      if (!E2E_DB_ENABLED) return;
      await expect(asTenant(a.companyId, () => prisma.extensionAuditEvent.updateMany({ where: { companyId: a.companyId }, data: { actorId: randomUUID() } }))).rejects.toThrow(/immutable/);
      await expect(asTenant(a.companyId, () => prisma.extensionManifestVersion.deleteMany({ where: { companyId: a.companyId } }))).rejects.toThrow(/immutable/);
    });
  });

  describe('protected services', () => {
    it('never writes stock or accounting ledgers', async () => {
      if (!E2E_DB_ENABLED) return;
      expect(await ledgerCounts(a.companyId)).toEqual(ledgerBefore);
      const ledgerAction = manifest((m) => {
        m.id = 'stock-poster';
        m.entities[0].key = 'stock_ledger';
        m.screens.forEach((s: { entity: string }) => (s.entity = 'stock_ledger'));
        m.workflows[0].entity = 'stock_ledger';
        m.screens[2].actions.push({ key: 'post', label: 'Post', action: 'ledger.post' });
      });
      const res = await (await as(a.users.owner)).post(`${BASE}/validate`).send({ manifest: ledgerAction }).expect(200);
      const codes = unwrap<{ errors: { code: string }[] }>(res.body).errors.map((e) => e.code);
      expect(codes).toEqual(expect.arrayContaining(['RESERVED_IDENTIFIER', 'UNSUPPORTED_ACTION']));
    });

    it('never writes configuration drafts, versions or custom fields', async () => {
      if (!E2E_DB_ENABLED) return;
      expect(await configCounts(a.companyId)).toEqual(configBefore);
    });

    it('follows the published configuration: a required module turned off makes the extension unavailable', async () => {
      if (!E2E_DB_ENABLED) return;
      await app.get(ConfigDraftService).create({ companyId: a.companyId, moduleKey: 'goods-receipts', enabled: false, actorId: a.users.owner.id });
      // A draft alone changes nothing.
      await (await as(a.users.staff)).get(RECORDS).expect(200);
      await app.get(ConfigPublishService).publish({ companyId: a.companyId, expectedBaseVersion: 0, actorId: a.users.owner.id });

      const res = await (await as(a.users.staff)).get(RECORDS).expect(403);
      expect(errorOf(res).code).toBe('EXTENSION_UNAVAILABLE');
      expect(await sidebarPaths(a.users.owner)).not.toContain(`/extensions/${EXT}/temperature-logs`);
      const owner = await as(a.users.owner);
      const list = unwrap<{ extensionId: string; compatibility: { status: string } }[]>((await owner.get(BASE).expect(200)).body);
      expect(list.find((x) => x.extensionId === EXT)?.compatibility.status).toBe('incompatible');
      await owner.post(`${BASE}/${EXT}/disable`).expect(200);
      const enable = await owner.post(`${BASE}/${EXT}/enable`).expect(422);
      expect(errorOf(enable).details?.errors?.map((e) => e.code)).toEqual(['MODULE_DISABLED']);

      const draft = await prisma.tenantModuleConfig.findFirstOrThrow({ where: { companyId: a.companyId, shopId: null, moduleKey: 'goods-receipts' } });
      await app.get(ConfigDraftService).update({ companyId: a.companyId, id: draft.id, expectedRevision: draft.revision, enabled: true, actorId: a.users.owner.id });
      await app.get(ConfigPublishService).publish({ companyId: a.companyId, expectedBaseVersion: 1, actorId: a.users.owner.id });
      await owner.post(`${BASE}/${EXT}/enable`).expect(200);
    });
  });

  describe('uninstall', () => {
    it('previews and blocks an unsafe uninstall', async () => {
      if (!E2E_DB_ENABLED) return;
      const owner = await as(a.users.owner);
      const preview = unwrap<{ safe: boolean; blockers: { code: string }[] }>((await owner.get(`${BASE}/${EXT}/uninstall-preview`).expect(200)).body);
      expect(preview.safe).toBe(false);
      expect(preview.blockers.map((x) => x.code).sort()).toEqual(['DEPENDENT_DATA', 'EXTENSION_ENABLED']);
      const res = await owner.post(`${BASE}/${EXT}/uninstall`).expect(409);
      expect(errorOf(res).code).toBe('EXTENSION_UNINSTALL_BLOCKED');
      expect(await asTenant(a.companyId, () => prisma.extensionRecord.count())).toBe(1);
    });

    it('uninstalls once disabled and emptied, freeing identifiers and keeping history', async () => {
      if (!E2E_DB_ENABLED) return;
      const owner = await as(a.users.owner);
      // REVIEWED is terminal: records in it can no longer be edited, but can be deleted.
      const list = unwrap<{ items: { id: string; revision: number }[] }>((await owner.get(RECORDS).expect(200)).body);
      for (const item of list.items) await owner.delete(`${RECORDS}/${item.id}`).query({ revision: item.revision }).expect(200);
      await owner.post(`${BASE}/${EXT}/disable`).expect(200);
      const preview = unwrap<{ safe: boolean; keeps: { versions: number } }>((await owner.get(`${BASE}/${EXT}/uninstall-preview`).expect(200)).body);
      expect(preview).toMatchObject({ safe: true, keeps: { versions: 2 } });

      const res = await owner.post(`${BASE}/${EXT}/uninstall`).expect(200);
      expect(unwrap<{ status: string }>(res.body).status).toBe('UNINSTALLED');
      expect(await asTenant(a.companyId, () => prisma.extensionRegistryEntry.count())).toBe(0);
      expect(await asTenant(a.companyId, () => prisma.extensionManifestVersion.count())).toBe(2);
      const trail = unwrap<{ operation: string; outcome: string; actor: { id: string } | null }[]>((await owner.get(`${BASE}/${EXT}/audit`).query({ take: 100 }).expect(200)).body);
      expect(trail[0]).toMatchObject({ operation: 'UNINSTALL', outcome: 'SUCCEEDED', actor: { id: a.users.owner.id } });
      expect(new Set(trail.map((e) => e.operation))).toEqual(new Set(['INSTALL', 'ENABLE', 'DISABLE', 'UPGRADE', 'ROLLBACK', 'UNINSTALL']));
      // B's installation of the same extension is unaffected.
      expect(await asTenant(b.companyId, () => prisma.extensionRegistryEntry.count())).toBeGreaterThan(0);
    });

    it('can be installed again after an uninstall', async () => {
      if (!E2E_DB_ENABLED) return;
      const res = await (await as(a.users.owner)).post(BASE).send({ manifest: manifest() }).expect(201);
      expect(unwrap<{ status: string; version: string }>(res.body)).toMatchObject({ status: 'INSTALLED', version: '1.0.0' });
    });
  });
});
