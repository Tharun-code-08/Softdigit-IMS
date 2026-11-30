import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Line = { lineNo: number; description: string; quantity: string; unitPrice: string; discountAmount: string; gstRate: string; taxableValue: string; cgstAmount: string; sgstAmount: string; igstAmount: string; cessAmount: string; lineValue: string };
type Totals = { totalValue: string; totalCgst: string; totalSgst: string; totalIgst: string; totalCess: string; taxableValue: string };
type InvoicePreview = { lines: Line[]; totals: Totals; supplyType: string; placeOfSupply: string; pricesIncludeTax: boolean; creditLimitWarning: string | null };
type Invoice = { id: string; invoiceNumber: string; totalValue: string; totalCgst: string; totalSgst: string; totalIgst: string; totalCess: string; placeOfSupply: string; items: Line[] };
type CreditNotePreview = { lines: Line[]; totals: Totals; appliesToInvoice: string | null; leftAsCredit: string | null };
type CreditNote = { id: string; amount: string; appliedAmt: string; cgstAmount: string; sgstAmount: string; igstAmount: string; items: Line[] };
type BillLine = { lineNo: number; description: string; accountId: string | null; taxableValue: string; cgstAmount: string; sgstAmount: string; igstAmount: string; cessAmount: string; lineValue: string };
type BillPreview = { lines: BillLine[]; totals: Omit<Totals, 'taxableValue'> & { taxableValue: string }; payable: string; tds: { amount: string } | null; reverseCharge: boolean };
type Bill = { id: string; billNumber: string; totalValue: string; taxableValue: string; totalCgst: string; totalSgst: string; totalIgst: string; tdsAmount: string; items: BillLine[] };
type BillAccounts = { booksActive: boolean; accounts: { id: string; code: string; name: string; rootType: string; accountType: string | null }[] };

const LINE_FIELDS = ['description', 'quantity', 'unitPrice', 'discountAmount', 'gstRate', 'taxableValue', 'cgstAmount', 'sgstAmount', 'igstAmount', 'cessAmount', 'lineValue'] as const;
const BILL_LINE_FIELDS = ['description', 'accountId', 'taxableValue', 'cgstAmount', 'sgstAmount', 'igstAmount', 'cessAmount', 'lineValue'] as const;
const pick = <T extends object, K extends keyof T>(row: T, keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, String(row[k])]));
const num = (v: string | number | null | undefined) => Number(v ?? 0).toFixed(2);

/**
 * Mobile 2.4, A14: the phone shows the server's totals before saving (invoices, credit notes, bills without a goods
 * receipt) and retries saves safely. Each preview runs the same code as create and saves nothing; credit notes and
 * supplier bills take an idempotency key, so a retry (even one sent while the first is still running) makes one
 * document; people who make bills without the chart of accounts get the accounts a bill line can use.
 */
describe('Phone document previews and safe retries (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  /** A person of the company's shop in the SALES role, with these permissions in this company (none of the books). */
  async function staff(ctx: WorkflowContext, extra: string[]) {
    const email = `${uniqueCode('clerk').toLowerCase()}@e2e.local`;
    const password = 'E2eUser@123';
    await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
      const permissions = [...(Array.isArray(role.permissions) ? (role.permissions as string[]) : []), ...extra];
      await prisma.systemSetting.upsert({ where: { key: rolePermissionsKey(ctx.companyId) }, create: { key: rolePermissionsKey(ctx.companyId), value: { SALES: permissions } }, update: { value: { SALES: permissions } } });
      await prisma.user.create({ data: { name: 'Billing clerk', email, passwordHash: await bcrypt.hash(password, 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, password)).accessToken);
  }

  const audited = (entityType: string, entityId: string) => asSystem(() => prisma.auditLog.count({ where: { entityType, entityId, action: 'CREATE' } }));

  it('previews an invoice exactly as it is saved, warns of the credit limit, and replays a retried key', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await activateBooks(app, ctx);
    const today = todayDateString();
    const body = {
      shopId: ctx.shopId,
      customerId: ctx.customerId,
      invoiceDate: today,
      items: [
        { productId: ctx.productId, quantity: 2 },
        { description: 'Installation', quantity: 3, unitPrice: 100, discountAmount: 10, gstRate: 18, cessRate: 1 },
      ],
    };

    const preview = ok<InvoicePreview>(await api.post('/api/v1/invoices/preview').send(body));
    expect(preview.creditLimitWarning).toBeNull();
    // A preview saves nothing.
    expect(await asSystem(() => prisma.invoiceHeader.count({ where: { customerId: ctx.customerId } }))).toBe(0);

    const key = uniqueCode('inv-key');
    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').set('X-Idempotency-Key', key).send(body));
    expect(num(invoice.totalValue)).toBe(num(preview.totals.totalValue));
    expect([invoice.totalCgst, invoice.totalSgst, invoice.totalIgst, invoice.totalCess].map(num)).toEqual(
      [preview.totals.totalCgst, preview.totals.totalSgst, preview.totals.totalIgst, preview.totals.totalCess].map(num),
    );
    expect(invoice.placeOfSupply).toBe(preview.placeOfSupply);
    expect(invoice.items.map((l) => pick(l, LINE_FIELDS))).toEqual(preview.lines.map((l) => pick(l, LINE_FIELDS)));
    // 3 × 100 − 10 = 290 taxable; 18% GST and 1% cess on it.
    expect(num(preview.lines[1].taxableValue)).toBe('290.00');
    expect(num(preview.lines[1].lineValue)).toBe(num(290 * 1.19));

    // The same key again, and twice at once: still the one invoice.
    expect(ok<Invoice>(await api.post('/api/v1/invoices').set('X-Idempotency-Key', key).send(body)).id).toBe(invoice.id);
    const key2 = uniqueCode('inv-key');
    const [a, b] = await Promise.all([api.post('/api/v1/invoices').set('X-Idempotency-Key', key2).send(body), api.post('/api/v1/invoices').set('X-Idempotency-Key', key2).send(body)]);
    expect(ok<Invoice>(a).id).toBe(ok<Invoice>(b).id);
    expect(await asSystem(() => prisma.invoiceHeader.count({ where: { customerId: ctx.customerId } }))).toBe(2);

    // Prices that include GST: the preview and the invoice agree, and 118 at 18% is 118 in all.
    await asSystem(() =>
      prisma.companySetting.upsert({
        where: { companyId_key: { companyId: ctx.companyId, key: 'tax.pricesIncludeTax' } },
        create: { companyId: ctx.companyId, key: 'tax.pricesIncludeTax', value: 'true' },
        update: { value: 'true' },
      }),
    );
    const inclusive = { ...body, items: [{ description: 'Repair', quantity: 1, unitPrice: 118, gstRate: 18 }] };
    const inclusivePreview = ok<InvoicePreview>(await api.post('/api/v1/invoices/preview').send(inclusive));
    expect(inclusivePreview.pricesIncludeTax).toBe(true);
    expect(num(inclusivePreview.totals.totalValue)).toBe('118.00');
    expect(num(inclusivePreview.lines[0].taxableValue)).toBe('100.00');
    const inclusiveInvoice = ok<Invoice>(await api.post('/api/v1/invoices').send(inclusive));
    expect(inclusiveInvoice.items.map((l) => pick(l, LINE_FIELDS))).toEqual(inclusivePreview.lines.map((l) => pick(l, LINE_FIELDS)));

    // Over the credit limit: the preview warns, create refuses.
    await asSystem(() => prisma.customer.update({ where: { id: ctx.customerId }, data: { creditLimit: 100 } }));
    const over = ok<InvoicePreview>(await api.post('/api/v1/invoices/preview').send(inclusive));
    expect(over.creditLimitWarning).toMatch(/over their credit limit of 100\.00/);
    expect((await api.post('/api/v1/invoices').send(inclusive)).status).toBe(409);

    // Only lines are previewed; and someone who cannot make invoices cannot preview them.
    expect((await api.post('/api/v1/invoices/preview').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 10 })).status).toBe(400);
    const seller = await staff(ctx, []);
    expect((await seller.post('/api/v1/invoices/preview').send(inclusive)).status).toBe(403);
  });

  it('previews a credit note with what settles its invoice, and makes one credit note per key', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await activateBooks(app, ctx);
    const invoice = ok<Invoice>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ description: 'Consulting', quantity: 1, unitPrice: 1000, gstRate: 18 }] }),
    );
    const body = { customerId: ctx.customerId, invoiceId: invoice.id, reason: 'Price agreed lower', items: [{ description: 'Price adjustment', quantity: 1, unitPrice: 100, gstRate: 18 }] };

    const preview = ok<CreditNotePreview>(await api.post('/api/v1/credit-notes/preview').send(body));
    expect(num(preview.totals.totalValue)).toBe('118.00');
    expect([num(preview.appliesToInvoice), num(preview.leftAsCredit)]).toEqual(['118.00', '0.00']);
    expect(await asSystem(() => prisma.creditNote.count({ where: { customerId: ctx.customerId } }))).toBe(0);

    const key = uniqueCode('cn-key');
    const note = ok<CreditNote>(await api.post('/api/v1/credit-notes').set('X-Idempotency-Key', key).send(body));
    expect(note).toMatchObject({ appliedAmt: '118' });
    expect(num(note.amount)).toBe(num(preview.totals.totalValue));
    expect(note.items.map((l) => pick(l, LINE_FIELDS))).toEqual(preview.lines.map((l) => pick(l, LINE_FIELDS)));
    expect(await audited('CREDIT_NOTE', note.id)).toBe(1);

    // Retried (header or body), and twice at once: one credit note, the invoice credited once.
    expect(ok<CreditNote>(await api.post('/api/v1/credit-notes').send({ ...body, idempotencyKey: key })).id).toBe(note.id);
    const key2 = uniqueCode('cn-key');
    const twice = await Promise.all([1, 2].map(() => api.post('/api/v1/credit-notes').set('X-Idempotency-Key', key2).send(body)));
    expect(ok<CreditNote>(twice[0]).id).toBe(ok<CreditNote>(twice[1]).id);
    expect(await asSystem(() => prisma.creditNote.count({ where: { customerId: ctx.customerId } }))).toBe(2);
    const credited = ok<{ creditedValue: string }>(await api.get(`/api/v1/invoices/${invoice.id}`));
    expect(num(credited.creditedValue)).toBe('236.00');
    // A key used for another credit note is refused, not replayed.
    expect((await api.post('/api/v1/credit-notes').set('X-Idempotency-Key', key).send({ ...body, reason: 'Something else' })).status).toBe(409);

    // More than is still owed: the rest stays as credit.
    const big = ok<CreditNotePreview>(await api.post('/api/v1/credit-notes/preview').send({ ...body, items: [{ description: 'Refund', quantity: 1, unitPrice: 1000, gstRate: 18 }] }));
    expect([num(big.appliesToInvoice), num(big.leftAsCredit)]).toEqual(['944.00', '236.00']);

    const seller = await staff(ctx, []);
    expect((await seller.post('/api/v1/credit-notes/preview').send(body)).status).toBe(403);
  });

  it('gives a billing clerk the accounts a bill line can use, previews bills as saved, and replays retried keys', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await activateBooks(app, ctx);
    const clerk = await staff(ctx, ['billing:write']);

    // Without the chart of accounts, the accounts a bill line can be charged to: expense and asset ones, no bank.
    expect((await clerk.get('/api/v1/accounting/accounts')).status).toBe(403);
    const choices = ok<BillAccounts>(await clerk.get('/api/v1/supplier-bills/accounts'));
    expect(choices.booksActive).toBe(true);
    expect(choices.accounts.length).toBeGreaterThan(0);
    expect(choices.accounts.every((a) => a.rootType === 'EXPENSE' || a.rootType === 'ASSET')).toBe(true);
    expect(choices.accounts.some((a) => a.code === '1121')).toBe(false);
    const expense = choices.accounts.find((a) => a.rootType === 'EXPENSE')!;

    const supplierInvoiceNumber = uniqueCode('SINV');
    const body = {
      shopId: ctx.shopId,
      supplierId: ctx.supplierId,
      supplierInvoiceNumber,
      billDate: todayDateString(),
      items: [{ description: 'Shop electricity', accountId: expense.id, quantity: 1, unitCost: 2000, gstRate: 18 }],
    };
    // With the books active every line names its account.
    expect((await clerk.post('/api/v1/supplier-bills/preview').send({ ...body, items: [{ description: 'No account', quantity: 1, unitCost: 10 }] })).status).toBe(400);
    const preview = ok<BillPreview>(await clerk.post('/api/v1/supplier-bills/preview').send(body));
    expect(num(preview.totals.taxableValue)).toBe('2000.00');
    expect(await asSystem(() => prisma.supplierBillHeader.count({ where: { supplierId: ctx.supplierId } }))).toBe(0);

    const key = uniqueCode('bill-key');
    const bill = ok<Bill>(await clerk.post('/api/v1/supplier-bills').set('X-Idempotency-Key', key).send(body));
    expect(num(bill.totalValue)).toBe(num(preview.totals.totalValue));
    expect(num(Number(bill.totalValue) - Number(bill.tdsAmount))).toBe(num(preview.payable));
    expect(bill.items.map((l) => pick(l, BILL_LINE_FIELDS))).toEqual(preview.lines.map((l) => pick(l, BILL_LINE_FIELDS)));
    expect(await audited('SUPPLIER_BILL', bill.id)).toBe(1);
    // The retry returns the bill (not "already recorded"); the recorded invoice number is told on preview.
    expect(ok<Bill>(await clerk.post('/api/v1/supplier-bills').set('X-Idempotency-Key', key).send(body)).id).toBe(bill.id);
    expect((await clerk.post('/api/v1/supplier-bills/preview').send(body)).status).toBe(409);
    const key2 = uniqueCode('bill-key');
    const other = { ...body, supplierInvoiceNumber: uniqueCode('SINV') };
    const twice = await Promise.all([1, 2].map(() => clerk.post('/api/v1/supplier-bills').set('X-Idempotency-Key', key2).send(other)));
    expect(ok<Bill>(twice[0]).id).toBe(ok<Bill>(twice[1]).id);
    expect(await asSystem(() => prisma.supplierBillHeader.count({ where: { supplierId: ctx.supplierId } }))).toBe(2);
    expect((await clerk.post('/api/v1/supplier-bills').set('X-Idempotency-Key', key).send({ ...body, remarks: 'changed' })).status).toBe(409);

    // A bill from a posted goods receipt: the retry returns it; a new request is "already billed".
    const supplierName = ok<{ supplierName: string }>(await api.get(`/api/v1/suppliers/${ctx.supplierId}`)).supplierName;
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 4, purchaseRate: 50 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const grBody = { supplierId: ctx.supplierId, supplierInvoiceNumber: uniqueCode('SINV') };
    const grPreview = ok<{ totals: { totalValue: string } }>(await clerk.post(`/api/v1/supplier-bills/from-gr/${gr.id}/preview`).send(grBody));
    const grKey = uniqueCode('gr-key');
    const grBill = ok<Bill>(await clerk.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).set('X-Idempotency-Key', grKey).send(grBody));
    expect(num(grBill.totalValue)).toBe(num(grPreview.totals.totalValue));
    expect(ok<Bill>(await clerk.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).set('X-Idempotency-Key', grKey).send(grBody)).id).toBe(grBill.id);
    expect((await clerk.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send(grBody)).status).toBe(409);

    // Not for those who cannot make bills; and not with supplier bills switched off.
    const seller = await staff(ctx, []);
    expect((await seller.get('/api/v1/supplier-bills/accounts')).status).toBe(403);
    expect((await seller.post('/api/v1/supplier-bills/preview').send(body)).status).toBe(403);
    // Supplier payments need supplier bills: both go off.
    for (const moduleKey of ['supplier-payments', 'supplier-bills']) await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey, enabled: false, actorId: ctx.user.id });
    const active = await asSystem(() => prisma.configVersion.findFirst({ where: { companyId: ctx.companyId }, orderBy: { version: 'desc' }, select: { version: true } }));
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: active?.version ?? 0, actorId: ctx.user.id });
    expect((await api.get('/api/v1/supplier-bills/accounts')).status).toBe(403);
    expect((await api.post('/api/v1/supplier-bills/preview').send(body)).status).toBe(403);
  });
});
