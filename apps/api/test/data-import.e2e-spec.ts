import type { INestApplication } from '@nestjs/common';
import { ImportStatus, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as XLSX from 'xlsx';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { DataImportProcessor } from '../src/modules/data-import/data-import.processor';
import { ImportCommitService } from '../src/modules/data-import/import-commit.service';
import { importLimitsOverrideKey } from '../src/modules/data-import/import-quota.service';
import { StockService } from '../src/modules/stock/stock.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * E21 data imports end to end: real HTTP API, the BullMQ worker, PostgreSQL
 * with RLS enforced. Covers the import lifecycle for every domain, the failure
 * scenarios (invalid rows, duplicates, missing references, a database failure
 * mid-commit, worker retries, concurrent and repeated requests), rollback,
 * quotas, permissions and tenant isolation.
 */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;

type Api = ReturnType<typeof authed>;
type Job = { id: string; status: ImportStatus; counts: Record<string, number>; mapping: Record<string, number | null>; error: { code: string; message: string } | null; reconciliation: Record<string, unknown> | null; replayed?: boolean };

const csv = (rows: (string | number)[][]) => Buffer.from(rows.map((r) => r.join(',')).join('\n') + '\n');
function xlsx(rows: (string | number)[][], sheet = 'Data', extra?: { name: string; rows: (string | number)[][] }): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), sheet);
  if (extra) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(extra.rows), extra.name);
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

let keySeq = 0;
const newKey = () => `e2e-${Date.now().toString(36)}-${++keySeq}-${Math.random().toString(36).slice(2, 8)}`;

describeDb('Data imports (e2e)', () => {
  jest.setTimeout(180_000);
  let app: INestApplication;
  let prisma: PrismaService;
  let a: WorkflowContext;
  let apiA: Api;

  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const asTenant = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  async function upload(api: Api, domain: string, file: Buffer, name: string, opts: { key?: string; contentType?: string; defaultShopId?: string } = {}) {
    const req = api.post('/api/v1/imports').set('Idempotency-Key', opts.key ?? newKey()).field('domain', domain);
    if (opts.defaultShopId) req.field('defaultShopId', opts.defaultShopId);
    return req.attach('file', file, { filename: name, contentType: opts.contentType ?? (name.endsWith('.csv') ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') });
  }

  async function job(api: Api, id: string): Promise<Job> {
    const res = await api.get(`/api/v1/imports/${id}`);
    expect(res.status).toBe(200);
    return unwrap<Job>(res.body);
  }

  async function settle(api: Api, id: string, timeoutMs = 60_000): Promise<Job> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const current = await job(api, id);
      if (!([ImportStatus.VALIDATING, ImportStatus.IMPORTING, ImportStatus.ROLLBACK_PENDING] as ImportStatus[]).includes(current.status)) return current;
      if (Date.now() > deadline) throw new Error(`Import ${id} still ${current.status}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /** Upload, accept the suggested mapping and wait for validation. */
  async function staged(api: Api, domain: string, file: Buffer, name: string, opts: { defaultShopId?: string; mapping?: Record<string, number | null> } = {}) {
    const res = await upload(api, domain, file, name, { defaultShopId: opts.defaultShopId });
    // The body is in the expectation so a refusal says why.
    expect({ status: res.status, error: res.status === 201 ? undefined : res.body?.error }).toEqual({ status: 201, error: undefined });
    const uploaded = unwrap<Job>(res.body);
    expect(uploaded.status).toBe(ImportStatus.MAPPING_REQUIRED);
    const mapped = await api.put(`/api/v1/imports/${uploaded.id}/mapping`).send({ mapping: opts.mapping ?? uploaded.mapping, defaultShopId: opts.defaultShopId });
    expect(mapped.status).toBe(200);
    return settle(api, uploaded.id);
  }

  async function imported(api: Api, domain: string, file: Buffer, name: string, opts: { defaultShopId?: string } = {}) {
    const validated = await staged(api, domain, file, name, opts);
    expect(validated.status).toBe(ImportStatus.READY_TO_IMPORT);
    const confirmed = await api.post(`/api/v1/imports/${validated.id}/confirm`).send({});
    expect(confirmed.status).toBe(200);
    return settle(api, validated.id);
  }

  async function seedTenant(plan: SubscriptionPlan, role: RoleName = RoleName.OWNER) {
    const suffix = uniqueCode('IMP') + Math.random().toString(36).slice(2, 5).toUpperCase();
    const roleRow = await sys(() => prisma.role.findFirstOrThrow({ where: { name: role } }));
    const email = `imp-${suffix.toLowerCase()}@e2e.local`;
    const { company, shop } = await sys(() =>
      prisma.$transaction(async (tx) => {
        const company = await tx.company.create({ data: { companyCode: `CO-${suffix}`, companyName: `Import Co ${suffix}`, subscriptionPlan: plan, subscriptionStatus: SubscriptionStatus.ACTIVE, trialEndsAt: new Date(Date.now() + 7 * 86_400_000), subscriptionEndsAt: new Date(Date.now() + 365 * 86_400_000) } });
        const shop = await tx.shop.create({ data: { shopNumber: `S-${suffix}`.slice(0, 20), shopName: `Shop ${suffix}`, address: 'x', contactPerson: 'x', mobile: '+919800000001', email: `s-${suffix.toLowerCase()}@e2e.local`, companyId: company.id } });
        await tx.user.create({ data: { name: `Owner ${suffix}`, email, passwordHash: await bcrypt.hash('E2eOwner@123', 4), roleId: roleRow.id, shopId: shop.id } });
        return { company, shop };
      }),
    );
    const session = await login(app, email, 'E2eOwner@123');
    return { companyId: company.id, shopId: shop.id, api: authed(app, session.accessToken), userId: session.user.id };
  }

  async function addUser(ctx: { shopId: string }, role: RoleName) {
    const suffix = Math.random().toString(36).slice(2, 10);
    const roleRow = await sys(() => prisma.role.findFirstOrThrow({ where: { name: role } }));
    const email = `imp-${role.toLowerCase()}-${suffix}@e2e.local`;
    await sys(() => prisma.user.create({ data: { name: `${role} ${suffix}`, email, passwordHash: bcrypt.hashSync('E2eOwner@123', 4), roleId: roleRow.id, shopId: ctx.shopId } }));
    const session = await login(app, email, 'E2eOwner@123');
    return authed(app, session.accessToken);
  }

  beforeAll(async () => {
    app = await createE2eApp();
    await app.init();
    prisma = app.get(PrismaService);
    a = await seedWorkflowMasterData(app);
    apiA = authed(app, a.token);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const tag = () => Math.random().toString(36).slice(2, 7).toUpperCase();

  describe('products', () => {
    it('imports products from CSV through the whole lifecycle, attributed to the user', async () => {
      const t = tag();
      const file = csv([
        ['Item Name', 'SKU Code', 'Selling Price', 'Purchase Price', 'Category Name', 'Unit', 'Barcode', 'GST Rate', 'HSN', 'Reorder Level'],
        [`Rice ${t}`, `RICE-${t}`, '499', '420', 'Staples', 'BAG', `89${Date.now()}`.slice(0, 13), '5', '1006', '20'],
        [`Oil ${t}`, `OIL-${t}`, '210', '180', 'Staples', 'LTR', '', '5', '1507', '10'],
      ]);
      const done = await imported(apiA, 'PRODUCTS', file, 'products.csv', { defaultShopId: a.shopId });
      expect(done.status).toBe(ImportStatus.COMPLETED);
      expect(done.counts).toMatchObject({ total: 2, valid: 2, committed: 2, skipped: 0 });
      expect(done.reconciliation).toMatchObject({ products: 2, plants: 2 });

      const products = await asTenant(a.companyId, () => prisma.product.findMany({ where: { productCode: { in: [`RICE-${t}`, `OIL-${t}`] } }, include: { plants: true, barcodes: true } }));
      expect(products).toHaveLength(2);
      expect(products.find((p) => p.productCode === `RICE-${t}`)).toMatchObject({ uom: 'BAG', category: 'Staples' });
      expect(products.every((p) => p.plants[0]?.shopId === a.shopId)).toBe(true);
      expect(Number(products.find((p) => p.productCode === `RICE-${t}`)!.plants[0].minStockLevel)).toBe(20);

      const links = await asTenant(a.companyId, () => prisma.importRecordLink.count({ where: { importJobId: done.id, entityType: 'Product' } }));
      expect(links).toBe(2);
      const audits = await asTenant(a.companyId, () => prisma.auditLog.findMany({ where: { entityType: 'ImportJob', entityId: done.id }, select: { action: true, userId: true } }));
      expect(audits.map((x) => x.action)).toEqual(expect.arrayContaining(['IMPORT_UPLOADED', 'IMPORT_MAPPED', 'IMPORT_VALIDATED', 'IMPORT_CONFIRMED', 'IMPORT_COMPLETED']));
      expect(audits.filter((x) => x.action === 'IMPORT_CONFIRMED').every((x) => x.userId === a.user.id)).toBe(true);

      const history = unwrap<{ items: { id: string }[] }>((await apiA.get('/api/v1/imports?domain=PRODUCTS')).body);
      expect(history.items.map((i) => i.id)).toContain(done.id);
    });

    it('one invalid row among valid rows: nothing is written until the user explicitly skips it', async () => {
      const t = tag();
      const file = csv([
        ['SKU', 'Name', 'Category', 'Purchase Price', 'Selling Price'],
        [`A-${t}`, 'Good one', 'Misc', '1', '2'],
        [`B-${t}`, '', 'Misc', '-5', '2'],
        [`C-${t}`, 'Good two', 'Misc', '1', '2'],
      ]);
      const validated = await staged(apiA, 'PRODUCTS', file, 'mixed.csv', { defaultShopId: a.shopId });
      expect(validated.status).toBe(ImportStatus.VALIDATION_FAILED);
      expect(validated.counts).toMatchObject({ total: 3, valid: 2, invalid: 1 });
      expect(await asTenant(a.companyId, () => prisma.product.count({ where: { productCode: { in: [`A-${t}`, `C-${t}`] } } }))).toBe(0);

      const refused = await apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({});
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('IMPORT_HAS_ERRORS');

      const report = await apiA.get(`/api/v1/imports/${validated.id}/error-report?format=csv`);
      expect(report.status).toBe(200);
      expect(report.headers['content-type']).toContain('text/csv');
      expect(report.text).toContain('Row,Column,Original value,Severity,Error code,Explanation,Suggested correction');
      expect(report.text).toMatch(/3,Purchase Price,'?-5,ERROR,NEGATIVE_PRICE/);
      const xlsxReport = await apiA.get(`/api/v1/imports/${validated.id}/error-report?format=xlsx`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect((xlsxReport.body as Buffer).subarray(0, 2).toString()).toBe('PK');

      const ok = await apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({ skipInvalidRows: true });
      expect(ok.status).toBe(200);
      const done = await settle(apiA, validated.id);
      expect(done.status).toBe(ImportStatus.COMPLETED_WITH_WARNINGS);
      expect(done.counts).toMatchObject({ committed: 2, skipped: 1 });
      expect(await asTenant(a.companyId, () => prisma.product.count({ where: { productCode: { in: [`A-${t}`, `B-${t}`, `C-${t}`] } } }))).toBe(2);
      const skipped = await asTenant(a.companyId, () => prisma.importRow.findFirst({ where: { importJobId: done.id, rowNumber: 3 } }));
      expect(skipped?.status).toBe('SKIPPED');
    });

    it('all rows invalid: there is nothing to import', async () => {
      const file = csv([['SKU', 'Name', 'Category', 'Purchase Price', 'Selling Price'], ['', '', '', 'x', 'y'], ['=cmd()', 'n', 'c', '1', '1']]);
      const validated = await staged(apiA, 'PRODUCTS', file, 'bad.csv', { defaultShopId: a.shopId });
      expect(validated.status).toBe(ImportStatus.VALIDATION_FAILED);
      expect(validated.counts.valid).toBe(0);
      const res = await apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({ skipInvalidRows: true });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('IMPORT_NO_VALID_ROWS');
      const issues = unwrap<{ items: { code: string }[] }>((await apiA.get(`/api/v1/imports/${validated.id}/issues?severity=ERROR`)).body);
      expect(issues.items.map((i) => i.code)).toContain('FORMULA_INJECTION');
    });

    it('duplicate SKU records are reported, in the file and against existing products', async () => {
      const existing = await asTenant(a.companyId, () => prisma.product.findUniqueOrThrow({ where: { id: a.productId } }));
      const t = tag();
      const file = csv([['SKU', 'Name', 'Category', 'Purchase Price', 'Selling Price'], [`D-${t}`, 'One', 'Misc', '1', '2'], [`D-${t}`, 'Two', 'Misc', '1', '2'], [existing.productCode, 'Clash', 'Misc', '1', '2']]);
      const validated = await staged(apiA, 'PRODUCTS', file, 'dupes.csv', { defaultShopId: a.shopId });
      expect(validated.status).toBe(ImportStatus.VALIDATION_FAILED);
      expect(validated.counts).toMatchObject({ valid: 1, duplicate: 2 });
      const issues = unwrap<{ items: { code: string; rowNumber: number }[] }>((await apiA.get(`/api/v1/imports/${validated.id}/issues`)).body);
      expect(issues.items).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'DUPLICATE_IN_FILE', rowNumber: 3 }), expect.objectContaining({ code: 'SKU_EXISTS', rowNumber: 4 })]));
    });
  });

  describe('workbooks, suppliers and customers', () => {
    it('imports suppliers from a workbook after choosing the sheet', async () => {
      const t = tag();
      const file = xlsx([['Notes'], ['ignore me']], 'Readme', { name: 'Suppliers', rows: [['Supplier list'], [], ['Vendor Code', 'Vendor Name', 'Email', 'Phone', 'City'], [`V1-${t}`, 'Acme', 'a@example.com', '+919800000011', 'Pune'], [`V2-${t}`, 'Beta', '', '', '']] });
      const res = await upload(apiA, 'SUPPLIERS', file, 'vendors.xlsx');
      expect(res.status).toBe(201);
      const uploaded = unwrap<Job & { sheets: { name: string }[] }>(res.body);
      expect(uploaded.status).toBe(ImportStatus.UPLOADED);
      expect(uploaded.sheets.map((s) => s.name)).toEqual(['Readme', 'Suppliers']);
      const sheet = await apiA.post(`/api/v1/imports/${uploaded.id}/sheet`).send({ sheetName: 'Suppliers' });
      expect(sheet.status).toBe(200);
      const stagedJob = unwrap<Job & { headerRow: number; headers: string[] }>(sheet.body);
      expect(stagedJob.headerRow).toBe(3);
      expect(stagedJob.mapping).toMatchObject({ code: 0, name: 1, email: 2, phone: 3, city: 4 });
      await apiA.put(`/api/v1/imports/${uploaded.id}/mapping`).send({ mapping: stagedJob.mapping, profileName: `Vendors ${t}` }).expect(200);
      const validated = await settle(apiA, uploaded.id);
      expect(validated.status).toBe(ImportStatus.READY_TO_IMPORT);
      await apiA.post(`/api/v1/imports/${uploaded.id}/confirm`).send({}).expect(200);
      const done = await settle(apiA, uploaded.id);
      expect(done.status).toBe(ImportStatus.COMPLETED);
      expect(await asTenant(a.companyId, () => prisma.supplier.count({ where: { companyId: a.companyId, supplierCode: { in: [`V1-${t}`, `V2-${t}`] } } }))).toBe(2);
      const profiles = unwrap<{ name: string }[]>((await apiA.get('/api/v1/imports/mapping-profiles?domain=SUPPLIERS')).body);
      expect(profiles.map((p) => p.name)).toContain(`Vendors ${t}`);
    });

    it('imports customers with credit limits and terms into the store', async () => {
      const t = tag();
      const done = await imported(apiA, 'CUSTOMERS', csv([['Customer Code', 'Customer Name', 'Email', 'Credit Limit', 'Payment Terms', 'Shipping Address'], [`CU1-${t}`, 'Cafe One', 'c1@example.com', '25000', 'Net 15', 'Back gate'], [`CU2-${t}`, 'Cafe Two', '', '', '', '']]), 'customers.csv', { defaultShopId: a.shopId });
      expect(done.status).toBe(ImportStatus.COMPLETED);
      const customer = await asTenant(a.companyId, () => prisma.customer.findFirstOrThrow({ where: { shopId: a.shopId, customerCode: `CU1-${t}` } }));
      expect(Number(customer.creditLimit)).toBe(25000);
      expect(customer).toMatchObject({ paymentTerms: 'Net 15', shippingAddress: 'Back gate' });
    });
  });

  describe('opening stock and opening balances', () => {
    let skuA: string;
    let skuB: string;
    let stockImportId: string;

    beforeAll(async () => {
      const t = tag();
      skuA = `OS-A-${t}`;
      skuB = `OS-B-${t}`;
      const done = await imported(apiA, 'PRODUCTS', csv([['SKU', 'Name', 'Category', 'Purchase Price', 'Selling Price'], [skuA, 'Stock A', 'Misc', '10', '15'], [skuB, 'Stock B', 'Misc', '4', '6']]), 'stock-products.csv', { defaultShopId: a.shopId });
      expect(done.status).toBe(ImportStatus.COMPLETED);
    });

    it('missing warehouse references block the whole opening stock import', async () => {
      const validated = await staged(apiA, 'OPENING_STOCK', csv([['SKU', 'Store', 'Quantity', 'Unit Cost'], [skuA, 'NO-SUCH-STORE', '5', '10'], [skuB, '', '5', '4']]), 'stock-bad.csv', { defaultShopId: a.shopId });
      expect(validated.status).toBe(ImportStatus.VALIDATION_FAILED);
      const res = await apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({ skipInvalidRows: true });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/all-or-nothing/);
      expect(await asTenant(a.companyId, () => prisma.stockLedger.count({ where: { idempotencyKey: { startsWith: `import:${validated.id}` } } }))).toBe(0);
      await apiA.post(`/api/v1/imports/${validated.id}/cancel`).expect(200);
    });

    it('a database failure during the commit leaves no stock movements, and a retry succeeds once', async () => {
      const stock = app.get(StockService);
      const real = stock.postMovement.bind(stock);
      let calls = 0;
      const spy = jest.spyOn(stock, 'postMovement').mockImplementation(async (tx, payload) => {
        calls += 1;
        if (calls === 2) throw new Error('simulated: relation "stock_ledger" is locked by a failing disk');
        return real(tx, payload);
      });
      const validated = await staged(apiA, 'OPENING_STOCK', csv([['SKU', 'Quantity', 'Unit Cost', 'Value'], [skuA, '12', '10', '120'], [skuB, '30', '4', '120']]), 'stock.csv', { defaultShopId: a.shopId });
      expect(validated.status).toBe(ImportStatus.READY_TO_IMPORT);
      stockImportId = validated.id;
      await apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({}).expect(200);
      const failed = await settle(apiA, validated.id);
      expect(failed.status).toBe(ImportStatus.FAILED);
      expect(failed.error?.code).toBe('COMMIT_FAILED');
      spy.mockRestore();
      // Nothing from the first attempt survived: no ledger rows, no stock, no links.
      expect(await asTenant(a.companyId, () => prisma.stockLedger.count({ where: { idempotencyKey: { startsWith: `import:${validated.id}:` } } }))).toBe(0);
      expect(await asTenant(a.companyId, () => prisma.importRecordLink.count({ where: { importJobId: validated.id } }))).toBe(0);
      const usageBefore = await asTenant(a.companyId, () => prisma.importQuotaUsage.findFirst({ where: { companyId: a.companyId } }));

      // The user retries after the failure (and a timeout): two confirms at once.
      const [one, two] = await Promise.all([apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({}), apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({})]);
      // One confirm wins; the other either replays it (200) or lost the race (409). Never two commits.
      expect([one.status, two.status]).toContain(200);
      expect([one.status, two.status].every((s) => s === 200 || s === 409)).toBe(true);
      const done = await settle(apiA, validated.id);
      expect(done.status).toBe(ImportStatus.COMPLETED);
      expect(done.reconciliation).toMatchObject({ ledgerEntries: 2, quantity: '42', value: '240.00', reconciled: true });
      const usageAfter = await asTenant(a.companyId, () => prisma.importQuotaUsage.findFirst({ where: { companyId: a.companyId } }));
      // The retry was not counted against the monthly quota again.
      expect(usageAfter?.importsConfirmed).toBe(usageBefore?.importsConfirmed);

      const ledger = await asTenant(a.companyId, () => prisma.stockLedger.findMany({ where: { idempotencyKey: { startsWith: `import:${validated.id}:` } } }));
      expect(ledger).toHaveLength(2);
      expect(ledger.every((l) => l.transactionType === 'OPENING')).toBe(true);
      const summaries = await asTenant(a.companyId, () => prisma.stockSummary.findMany({ where: { shopId: a.shopId, product: { productCode: { in: [skuA, skuB] } } }, include: { product: true } }));
      expect(Object.fromEntries(summaries.map((s) => [s.product.productCode, Number(s.currentStock)]))).toEqual({ [skuA]: 12, [skuB]: 30 });

      // Running the commit again (a worker retry after success) is a no-op.
      await asTenant(a.companyId, () => app.get(ImportCommitService).commit(validated.id));
      expect(await asTenant(a.companyId, () => prisma.stockLedger.count({ where: { idempotencyKey: { startsWith: `import:${validated.id}:` } } }))).toBe(2);
    });

    it('a second opening stock import for the same products is refused', async () => {
      const validated = await staged(apiA, 'OPENING_STOCK', csv([['SKU', 'Quantity', 'Unit Cost'], [skuA, '1', '10']]), 'stock-again.csv', { defaultShopId: a.shopId });
      expect(validated.status).toBe(ImportStatus.VALIDATION_FAILED);
      const issues = unwrap<{ items: { code: string }[] }>((await apiA.get(`/api/v1/imports/${validated.id}/issues`)).body);
      expect(issues.items.map((i) => i.code)).toContain('OPENING_STOCK_EXISTS');
      await apiA.post(`/api/v1/imports/${validated.id}/cancel`).expect(200);
    });

    it('rolling back products with live opening stock is blocked by the dependent stock', async () => {
      const productImport = await asTenant(a.companyId, () => prisma.importRecordLink.findFirstOrThrow({ where: { entityType: 'Product', reference: skuA }, select: { importJobId: true } }));
      const eligibility = unwrap<{ eligible: boolean; blockers: { reason: string }[] }>((await apiA.get(`/api/v1/imports/${productImport.importJobId}/rollback-eligibility`)).body);
      expect(eligibility.eligible).toBe(false);
      expect(eligibility.blockers.map((b) => b.reason).join(' ')).toMatch(/in stock/);
      const res = await apiA.post(`/api/v1/imports/${productImport.importJobId}/rollback`).send({ reason: 'Wrong prices' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ROLLBACK_NOT_ELIGIBLE');
    });

    it('rolls back opening stock with compensating ledger entries, once', async () => {
      const res = await apiA.post(`/api/v1/imports/${stockImportId}/rollback`).send({ reason: 'Counted the wrong warehouse' });
      expect(res.status).toBe(202);
      const done = await settle(apiA, stockImportId);
      expect(done.status).toBe(ImportStatus.ROLLED_BACK);
      const ledger = await asTenant(a.companyId, () => prisma.stockLedger.findMany({ where: { OR: [{ idempotencyKey: { startsWith: `import:${stockImportId}:` } }, { idempotencyKey: { startsWith: `import-reversal:${stockImportId}:` } }] } }));
      expect(ledger).toHaveLength(4); // history kept: 2 opening + 2 reversals
      expect(ledger.filter((l) => l.transactionType === 'ADJUSTMENT')).toHaveLength(2);
      const summaries = await asTenant(a.companyId, () => prisma.stockSummary.findMany({ where: { shopId: a.shopId, product: { productCode: { in: [skuA, skuB] } } } }));
      expect(summaries.every((s) => Number(s.currentStock) === 0)).toBe(true);

      const again = await apiA.post(`/api/v1/imports/${stockImportId}/rollback`).send({ reason: 'Second attempt' });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('IMPORT_ALREADY_ROLLED_BACK');
      await expect(asTenant(a.companyId, () => prisma.importRollback.create({ data: { importJobId: stockImportId, companyId: a.companyId, requestedBy: a.user.id, reason: 'dup' } }))).rejects.toThrow();
    });

    it('then the products can be rolled back (archived, because ledger history references them)', async () => {
      const productImport = await asTenant(a.companyId, () => prisma.importRecordLink.findFirstOrThrow({ where: { entityType: 'Product', reference: skuA }, select: { importJobId: true } }));
      await apiA.post(`/api/v1/imports/${productImport.importJobId}/rollback`).send({ reason: 'Re-importing with new prices' }).expect(202);
      const done = await settle(apiA, productImport.importJobId);
      expect(done.status).toBe(ImportStatus.ROLLED_BACK);
      const products = await asTenant(a.companyId, () => prisma.product.findMany({ where: { productCode: { in: [skuA, skuB] } } }));
      expect(products.every((p) => !p.isActive)).toBe(true);
      const ledgerKept = await asTenant(a.companyId, () => prisma.stockLedger.count({ where: { productId: { in: products.map((p) => p.id) } } }));
      expect(ledgerKept).toBe(4);
    });

    it('imports opening balances as balanced journals that appear in statements, and reverses them', async () => {
      const customer = await asTenant(a.companyId, () => prisma.customer.findUniqueOrThrow({ where: { id: a.customerId } }));
      const supplier = await asTenant(a.companyId, () => prisma.supplier.findUniqueOrThrow({ where: { id: a.supplierId } }));
      const file = csv([
        ['Account Type', 'Account', 'Debit', 'Credit', 'Currency', 'Date', 'Memo'],
        ['Customer', customer.customerCode, '1500.50', '', 'INR', '2026-03-31', 'Unpaid invoices'],
        ['Supplier', supplier.supplierCode, '', '800', '', '2026-03-31', ''],
        ['Cash', 'Cash in hand', '250', '', '', '2026-03-31', ''],
        ['Bank', 'Current account', '10000', '', '', '2026-03-31', ''],
      ]);
      const done = await imported(apiA, 'OPENING_BALANCES', file, 'balances.csv', { defaultShopId: a.shopId });
      expect(done.status).toBe(ImportStatus.COMPLETED);
      expect(done.reconciliation).toMatchObject({ journals: 4, totalDebit: '12550.50', totalCredit: '12550.50', reconciled: true });

      const journals = await asTenant(a.companyId, () => prisma.openingBalanceJournal.findMany({ where: { importJobId: done.id }, include: { lines: true } }));
      expect(journals).toHaveLength(4);
      for (const j of journals) {
        const debit = j.lines.reduce((s, l) => s + Number(l.debit), 0);
        const credit = j.lines.reduce((s, l) => s + Number(l.credit), 0);
        expect(debit).toBeCloseTo(credit, 2);
      }
      const statement = unwrap<{ closingBalance: number; entries: { type: string }[] }>((await apiA.get(`/api/v1/statements/customers/${a.customerId}`)).body);
      expect(statement.entries.map((e) => e.type)).toContain('OPENING_BALANCE');
      expect(statement.closingBalance).toBeCloseTo(1500.5, 2);
      const summary = unwrap<{ reconciled: boolean }>((await apiA.get('/api/v1/opening-balances/summary')).body);
      expect(summary.reconciled).toBe(true);

      // Ledger history is append-only, even for the owner of the rows.
      await expect(asTenant(a.companyId, () => prisma.openingBalanceLine.updateMany({ where: { journalId: journals[0].id }, data: { debit: 1 } }))).rejects.toThrow(/LEDGER_APPEND_ONLY/);
      await expect(asTenant(a.companyId, () => prisma.openingBalanceJournal.deleteMany({ where: { id: journals[0].id } }))).rejects.toThrow(/LEDGER_APPEND_ONLY/);

      await apiA.post(`/api/v1/imports/${done.id}/rollback`).send({ reason: 'Balances as of the wrong date' }).expect(202);
      const rolled = await settle(apiA, done.id);
      expect(rolled.status).toBe(ImportStatus.ROLLED_BACK);
      const net = await asTenant(a.companyId, () => prisma.openingBalanceLine.aggregate({ where: { journal: { importJobId: done.id } }, _sum: { debit: true, credit: true } }));
      expect(Number(net._sum.debit)).toBeCloseTo(Number(net._sum.credit), 2);
      expect(await asTenant(a.companyId, () => prisma.openingBalanceJournal.count({ where: { importJobId: done.id } }))).toBe(8);
      const after = unwrap<{ closingBalance: number }>((await apiA.get(`/api/v1/statements/customers/${a.customerId}`)).body);
      expect(after.closingBalance).toBeCloseTo(0, 2);
    });
  });

  describe('files, idempotency and retries', () => {
    it('rejects malicious, mislabelled and corrupted files', async () => {
      const cases: [Buffer, string, string, number, string][] = [
        [Buffer.from('MZ\x90\x00binary'), 'tool.exe', 'application/octet-stream', 400, 'UNSUPPORTED_FILE_TYPE'],
        [Buffer.from('SKU,Name\n1,a\n'), 'fake.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 422, 'INVALID_FILE_SIGNATURE'],
        [xlsx([['a']]), 'macro.xlsm', 'application/vnd.ms-excel.sheet.macroEnabled.12', 400, 'UNSUPPORTED_FILE_TYPE'],
        [Buffer.from([0x53, 0x4b, 0x55, 0x00, 0x2c, 0x41]), 'nul.csv', 'text/csv', 422, 'INVALID_FILE_SIGNATURE'],
        [Buffer.from('%PDF-1.7\n...'), 'doc.csv', 'text/csv', 422, 'INVALID_FILE_SIGNATURE'],
        [Buffer.from('SKU,Name\n"unterminated,1\n'), 'broken.csv', 'text/csv', 422, 'MALFORMED_CSV'],
        [Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(64)]), 'corrupt.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 422, 'CORRUPT_FILE'],
      ];
      for (const [buffer, name, type, status, code] of cases) {
        const res = await upload(apiA, 'PRODUCTS', buffer, name, { contentType: type });
        expect({ name, status: res.status, code: res.body?.error?.code }).toEqual({ name, status, code });
      }
    });

    it('a retried upload returns the same import; reusing the key for another file is refused', async () => {
      const key = newKey();
      const file = csv([['SKU', 'Name', 'Category', 'Purchase Price', 'Selling Price'], [`IDEM-${tag()}`, 'x', 'Misc', '1', '2']]);
      const [first, second] = await Promise.all([upload(apiA, 'PRODUCTS', file, 'idem.csv', { key }), upload(apiA, 'PRODUCTS', file, 'idem.csv', { key })]);
      expect([first.status, second.status]).toEqual([201, 201]);
      expect(unwrap<Job>(first.body).id).toBe(unwrap<Job>(second.body).id);
      const third = await upload(apiA, 'PRODUCTS', file, 'idem.csv', { key });
      expect(unwrap<Job>(third.body).replayed).toBe(true);
      const other = await upload(apiA, 'PRODUCTS', csv([['SKU'], ['other']]), 'other.csv', { key });
      expect(other.status).toBe(409);
      expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await asTenant(a.companyId, () => prisma.importJob.count({ where: { companyId: a.companyId, idempotencyKey: key } }))).toBe(1);
      await apiA.post(`/api/v1/imports/${unwrap<Job>(first.body).id}/cancel`).expect(200);
    });

    it('a worker that fails mid-commit with a transient error is retried without duplicating records', async () => {
      const commits = app.get(ImportCommitService);
      const real = commits.commit.bind(commits);
      let attempts = 0;
      const spy = jest.spyOn(commits, 'commit').mockImplementation(async (id, opts) => {
        attempts += 1;
        if (attempts === 1) throw new Error('ECONNRESET: worker lost its database connection');
        return real(id, opts);
      });
      const t = tag();
      const validated = await staged(apiA, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], [`W1-${t}`, 'Retry One'], [`W2-${t}`, 'Retry Two']]), 'retry.csv');
      await apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({}).expect(200);
      const done = await settle(apiA, validated.id, 90_000);
      spy.mockRestore();
      expect(attempts).toBeGreaterThanOrEqual(2);
      expect(done.status).toBe(ImportStatus.COMPLETED);
      expect(await asTenant(a.companyId, () => prisma.supplier.count({ where: { companyId: a.companyId, supplierCode: { in: [`W1-${t}`, `W2-${t}`] } } }))).toBe(2);
    });

    it('a commit stranded by a lost worker is picked up by maintenance', async () => {
      const t = tag();
      const validated = await staged(apiA, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], [`M1-${t}`, 'Stranded']]), 'stranded.csv');
      // Confirmed, but the queue never ran it (worker killed before picking it up).
      await asTenant(a.companyId, () => prisma.importJob.update({ where: { id: validated.id }, data: { status: ImportStatus.IMPORTING, confirmedBy: a.user.id, confirmedAt: new Date() } }));
      const result = await app.get(DataImportProcessor).maintenance(new Date(Date.now() + 16 * 60_000));
      expect(result.requeued).toBeGreaterThanOrEqual(1);
      const done = await settle(apiA, validated.id);
      expect(done.status).toBe(ImportStatus.COMPLETED);
    });

    it('cancels before the commit, and refuses to cancel during it', async () => {
      const validated = await staged(apiA, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], [`X-${tag()}`, 'Cancel me']]), 'cancel.csv');
      await apiA.post(`/api/v1/imports/${validated.id}/cancel`).expect(200);
      const res = await apiA.post(`/api/v1/imports/${validated.id}/confirm`).send({});
      expect(res.status).toBe(409);
      const importing = await staged(apiA, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], [`Y-${tag()}`, 'In flight']]), 'inflight.csv');
      await asTenant(a.companyId, () => prisma.importJob.update({ where: { id: importing.id }, data: { status: ImportStatus.IMPORTING } }));
      const refused = await apiA.post(`/api/v1/imports/${importing.id}/cancel`);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('IMPORT_NOT_CANCELLABLE');
      await asTenant(a.companyId, () => prisma.importJob.update({ where: { id: importing.id }, data: { status: ImportStatus.READY_TO_IMPORT } }));
      await apiA.post(`/api/v1/imports/${importing.id}/cancel`).expect(200);
    });
  });

  describe('quotas, permissions and tenant isolation', () => {
    it('enforces file size and concurrency limits, and a monthly limit that failed validation does not use', async () => {
      // Every plan has the same (large) import limits, so a per-company override narrows them here.
      const trial = await seedTenant(SubscriptionPlan.TRIAL);
      await sys(() => prisma.systemSetting.upsert({ where: { key: importLimitsOverrideKey(trial.companyId) }, create: { key: importLimitsOverrideKey(trial.companyId), value: { maxFileBytes: 2 * 1024 * 1024, maxConcurrentImports: 1 } }, update: { value: { maxFileBytes: 2 * 1024 * 1024, maxConcurrentImports: 1 } } }));
      const big = Buffer.from('SKU,Name\n' + 'x'.repeat(2 * 1024 * 1024 + 10) + ',y\n');
      const tooBig = await upload(trial.api, 'PRODUCTS', big, 'big.csv');
      expect(tooBig.status).toBe(429);
      expect(tooBig.body.error.code).toBe('IMPORT_FILE_TOO_LARGE');

      const first = await upload(trial.api, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], ['bad code!', '']]), 'a.csv');
      expect(first.status).toBe(201);
      const second = await upload(trial.api, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], ['S2', 'Two']]), 'b.csv');
      expect(second.status).toBe(429);
      expect(second.body.error.code).toBe('IMPORT_CONCURRENCY_LIMIT');

      const firstId = unwrap<Job>(first.body).id;
      await trial.api.put(`/api/v1/imports/${firstId}/mapping`).send({ mapping: unwrap<Job>(first.body).mapping }).expect(200);
      expect((await settle(trial.api, firstId)).status).toBe(ImportStatus.VALIDATION_FAILED);
      const quota = unwrap<{ usage: { importsConfirmed: number }; remaining: { imports: number } }>((await trial.api.get('/api/v1/imports/quota')).body);
      expect(quota.usage.importsConfirmed).toBe(0);
      await trial.api.post(`/api/v1/imports/${firstId}/cancel`).expect(200);

      await sys(() => prisma.systemSetting.upsert({ where: { key: importLimitsOverrideKey(trial.companyId) }, create: { key: importLimitsOverrideKey(trial.companyId), value: { maxImportsPerMonth: 1, maxConcurrentImports: 3 } }, update: { value: { maxImportsPerMonth: 1, maxConcurrentImports: 3 } } }));
      const ok = await imported(trial.api, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], ['Q1', 'One']]), 'q1.csv');
      expect(ok.status).toBe(ImportStatus.COMPLETED);
      const next = await staged(trial.api, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], ['Q2', 'Two']]), 'q2.csv');
      const blocked = await trial.api.post(`/api/v1/imports/${next.id}/confirm`).send({});
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('IMPORT_MONTHLY_LIMIT');
      expect((await job(trial.api, next.id)).status).toBe(ImportStatus.READY_TO_IMPORT);
    });

    it('requires import permissions: viewers cannot import, inventory managers cannot roll back', async () => {
      const viewer = await addUser(a, RoleName.VIEWER);
      const res = await upload(viewer, 'PRODUCTS', csv([['SKU'], ['x']]), 'v.csv');
      expect(res.status).toBe(403);
      const manager = await addUser(a, RoleName.INVENTORY_MANAGER);
      const done = await imported(manager, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], [`IM-${tag()}`, 'By manager']]), 'm.csv');
      expect(done.status).toBe(ImportStatus.COMPLETED);
      const rollback = await manager.post(`/api/v1/imports/${done.id}/rollback`).send({ reason: 'Not allowed to do this' });
      expect(rollback.status).toBe(403);
      // An admin can.
      await apiA.post(`/api/v1/imports/${done.id}/rollback`).send({ reason: 'Imported by mistake' }).expect(202);
      expect((await settle(apiA, done.id)).status).toBe(ImportStatus.ROLLED_BACK);
    });

    it("never exposes another tenant's imports, rows, issues, reports or rollbacks", async () => {
      const b = await seedTenant(SubscriptionPlan.PLUS);
      const mine = await staged(apiA, 'SUPPLIERS', csv([['Supplier Code', 'Supplier Name'], [`ISO-${tag()}`, '']]), 'iso.csv');
      for (const path of ['', '/rows', '/issues', '/error-report', '/rollback-eligibility']) {
        const res = await b.api.get(`/api/v1/imports/${mine.id}${path}`);
        expect({ path, status: res.status }).toEqual({ path, status: 404 });
      }
      for (const [method, path, body] of [['post', '/confirm', {}], ['post', '/cancel', {}], ['post', '/rollback', { reason: 'cross tenant' }], ['put', '/mapping', { mapping: {} }]] as const) {
        const res = await (b.api as unknown as Record<string, (p: string) => { send: (b: unknown) => Promise<{ status: number }> }>)[method](`/api/v1/imports/${mine.id}${path}`).send(body);
        expect({ path, status: res.status }).toEqual({ path, status: 404 });
      }
      const list = unwrap<{ items: { id: string }[] }>((await b.api.get('/api/v1/imports')).body);
      expect(list.items.map((i) => i.id)).not.toContain(mine.id);
      // RLS: even a direct query in B's context sees none of A's staged data.
      expect(await asTenant(b.companyId, () => prisma.importJob.count({ where: { id: mine.id } }))).toBe(0);
      expect(await asTenant(b.companyId, () => prisma.importRow.count({ where: { importJobId: mine.id } }))).toBe(0);
      expect(await asTenant(b.companyId, () => prisma.importIssue.count({ where: { importJobId: mine.id } }))).toBe(0);
      // And B cannot write rows into A's import.
      await expect(asTenant(b.companyId, () => prisma.importRow.create({ data: { importJobId: mine.id, companyId: a.companyId, rowNumber: 999, raw: [] } }))).rejects.toThrow();
      await apiA.post(`/api/v1/imports/${mine.id}/cancel`).expect(200);
    });
  });
});
