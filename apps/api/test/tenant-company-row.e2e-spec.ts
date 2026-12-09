import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/** Columns of `companies` that are for Softdigit's own staff (Control Center release 4). */
const STAFF_ONLY = ['suspendedAt', 'suspendedById', 'suspendedReason', 'complimentary'];
/** What a shop says about its company, in every shop response (SHOP_COMPANY_SELECT in shops.service.ts). */
const SHOP_COMPANY_FIELDS = ['address', 'brandingProfileId', 'companyCode', 'companyName', 'id', 'isActive', 'subscriptionPlan', 'subscriptionStatus'];
/** What the company routes say about a company, in every response (COMPANY_RESPONSE_SELECT in companies.service.ts). */
const COMPANY_FIELDS = ['address', 'brandingProfileId', 'companyCode', 'companyName', 'createdAt', 'id', 'isActive', 'subscriptionPlan', 'subscriptionStatus', 'updatedAt'];
/** What a tenant's backup file says about its company (the `company` list in modules/backup/export-policy.ts). */
const BACKUP_COMPANY_FIELDS = ['address', 'companyCode', 'companyName', 'createdAt', 'id', 'isActive', 'updatedAt'];

type Row = Record<string, unknown> & { id: string };

/** Every property name in a response body, at any depth. */
function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) keysOf(item, found);
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      found.add(key);
      keysOf(item, found);
    }
  }
  return found;
}

/**
 * Tenant responses once carried the whole companies row (`include: { company: true }`, or a bare `findUnique`), so
 * every column added to that row went out to each tenant's users: first the plan and payment columns, then the
 * platform suspension and the plan granted without payment. A supplier now carries no company, a shop names its
 * company with a fixed set of fields, and so do the company routes themselves. The backup file a tenant downloads
 * names its company by the central export list.
 */
describe('the company row in tenant responses (e2e)', () => {
  let app: INestApplication;
  let ctx: WorkflowContext;
  const reason = `staff-only note ${randomUUID()}`;
  const suspendedBy = randomUUID();
  jest.setTimeout(120_000);

  /** Values a leak would show. suspendedAt stays empty: a suspended company cannot use the API at all. */
  const setStaffColumns = (companyId: string) =>
    app.get(PrismaService).company.update({
      where: { id: companyId },
      data: { complimentary: true, suspendedReason: reason, suspendedById: suspendedBy },
    });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    ctx = await seedWorkflowMasterData(app);
    await setStaffColumns(ctx.companyId);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  /** The response's data, once it is shown to hold no staff-only column and none of the values set above. */
  const checked = <T>(res: Response): T => {
    const call = `${res.request.method} ${res.request.url}`;
    if (res.status >= 300) throw new Error(`${call} → ${res.status}: ${JSON.stringify(res.body)}`);
    const names = keysOf(res.body);
    expect({ call, staffOnly: STAFF_ONLY.filter((name) => names.has(name)) }).toEqual({ call, staffOnly: [] });
    const text = JSON.stringify(res.body);
    expect({ call, reason: text.includes(reason), suspendedBy: text.includes(suspendedBy) }).toEqual({ call, reason: false, suspendedBy: false });
    return unwrap<T>(res.body);
  };

  it('a supplier is returned without its company: detail, list, add, a repeated add and a change', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = authed(app, ctx.token);

    const detail = checked<Row>(await api.get(`/api/v1/suppliers/${ctx.supplierId}`));
    expect(detail).toMatchObject({ id: ctx.supplierId, companyId: ctx.companyId });

    const list = checked<Row[]>(await api.get('/api/v1/suppliers'));
    expect(list.map((row) => row.id)).toContain(ctx.supplierId);

    // The same key twice: the second answer is the supplier the first one made, read back.
    const key = randomUUID();
    const body = { supplierName: `Company row ${key.slice(0, 8)}` };
    const added = checked<Row>(await api.post('/api/v1/suppliers').set('x-idempotency-key', key).send(body));
    const again = checked<Row>(await api.post('/api/v1/suppliers').set('x-idempotency-key', key).send(body));
    expect(again.id).toBe(added.id);
    const changed = checked<Row>(await api.patch(`/api/v1/suppliers/${added.id}`).send({ contactPerson: 'Asha' }));
    expect(changed).toMatchObject({ id: added.id, contactPerson: 'Asha' });

    for (const supplier of [detail, ...list, added, again, changed]) expect(supplier).not.toHaveProperty('company');
  });

  it('a shop names its company with the same few fields: detail, list, add and a change', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = authed(app, ctx.token);

    const detail = checked<Row>(await api.get(`/api/v1/shops/${ctx.shopId}`));
    const list = checked<Row[]>(await api.get('/api/v1/shops'));
    expect(list.map((row) => row.id)).toContain(ctx.shopId);

    const tag = randomUUID().slice(0, 8).toUpperCase();
    const added = checked<Row>(
      await api.post('/api/v1/shops').send({
        shopNumber: `CR-${tag}`,
        shopName: `Company row ${tag}`,
        address: '3 Depot Road',
        contactPerson: 'Ops Lead',
        mobile: '+919876543210',
        email: `company-row-${tag.toLowerCase()}@e2e.local`,
      }),
    );
    const changed = checked<Row>(await api.patch(`/api/v1/shops/${added.id}`).send({ contactPerson: 'Asha' }));
    expect(changed).toMatchObject({ id: added.id, contactPerson: 'Asha' });

    for (const shop of [detail, ...list, added, changed]) {
      expect({ shop: shop.id, company: Object.keys(shop.company as object).sort() }).toEqual({ shop: shop.id, company: SHOP_COMPANY_FIELDS });
      expect(shop.company).toMatchObject({ id: ctx.companyId, companyName: expect.stringContaining('E2E Company') });
    }
  });

  it('the company routes name a company with the same few fields: list, detail, a change and a deactivation', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = authed(app, ctx.token);

    const list = checked<Row[]>(await api.get('/api/v1/companies'));
    expect(list.map((row) => row.id)).toEqual([ctx.companyId]);
    const detail = checked<Row>(await api.get(`/api/v1/companies/${ctx.companyId}`));
    expect(detail).toMatchObject({ id: ctx.companyId, companyName: expect.stringContaining('E2E Company'), isActive: true });
    const changed = checked<Row>(await api.patch(`/api/v1/companies/${ctx.companyId}`).send({ address: '9 Changed Lane' }));
    expect(changed).toMatchObject({ id: ctx.companyId, address: '9 Changed Lane' });

    // A company is deactivated only once no plant is linked to it, so a second company has its only plant unlinked first.
    const prisma = app.get(PrismaService);
    const other = await seedWorkflowMasterData(app);
    await setStaffColumns(other.companyId);
    await prisma.shop.update({ where: { id: other.shopId }, data: { companyId: null } });
    let deactivated: Row;
    try {
      deactivated = checked<Row>(await authed(app, other.token).delete(`/api/v1/companies/${other.companyId}`));
    } finally {
      // Linked again, so no orphaned plant is left in the database for the specs that run after this one.
      await prisma.shop.update({ where: { id: other.shopId }, data: { companyId: other.companyId } });
    }
    expect(deactivated).toMatchObject({ id: other.companyId, isActive: false });

    for (const company of [...list, detail, changed, deactivated]) {
      expect({ company: company.id, fields: Object.keys(company).sort() }).toEqual({ company: company.id, fields: COMPANY_FIELDS });
    }
  });

  it('the tenant backup file names the company by the central export list, and restore finds what it reads there', async () => {
    if (!E2E_DB_ENABLED) return;
    const backup = app.get(TenantBackupService);
    const company = await app.get(PrismaService).company.findUniqueOrThrow({ where: { id: ctx.companyId } });
    expect(company).toMatchObject({ complimentary: true, suspendedReason: reason, suspendedById: suspendedBy });

    // The two calls the backup job makes to write the file, then the call a restore makes to read it.
    const file = backup.serializeBackup(await backup.exportCompany(ctx.companyId));
    const restored = backup.parseBackupBuffer(file);

    expect(Object.keys(restored.company).sort()).toEqual(BACKUP_COMPANY_FIELDS);
    expect(STAFF_ONLY.filter((name) => name in restored.company)).toEqual([]);
    const text = JSON.stringify(restored);
    expect({ reason: text.includes(reason), suspendedBy: text.includes(suspendedBy) }).toEqual({ reason: false, suspendedBy: false });

    // Restore reads the company's id (to refuse another tenant's file) and its code (for the dry-run warning); nothing else.
    expect(restored.company.id).toBe(ctx.companyId);
    expect(backup.buildDryRunReport(restored, company)).toMatchObject({ sourceCompanyCode: company.companyCode, canApply: true });
  });
});
