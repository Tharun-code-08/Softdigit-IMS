import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Checked = { row: number; partyId: string | null; date: string | null; amount: string | null; errors: string[] };
type Preview = { booksStart: string; blocker: string | null; summary: { rows: number; ready: number; withProblems: number; total: string }; rows: Checked[] };
type Imported = { created: number; total: string; documents: { id: string; number: string; reference: string }[] };
type Listed = { id: string; number: string; reference: string; status: string; amount: string; open: string; dueDate: string | null };
type Aging = { rows: { partyId: string; total: string; documents?: { number: string; days: number; open: string }[] }[] };

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const dmy = (iso: string) => iso.split('-').reverse().join('-');

/**
 * Opening invoices and bills (accounting roadmap slice 8.2d): what customers owed and what was owed to suppliers when
 * the books started, taken on from a previous system as real documents posted against Temporary Opening.
 */
describe('Opening invoices and bills (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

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
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('takes on open invoices and bills that age, take payments and void like any other, outside GST and sales', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts, booksStartDate } = await activateBooks(app, ctx);
    expect(booksStartDate.slice(0, 10)).toBe(today);
    const customer = await asSystem(() => prisma.customer.findUniqueOrThrow({ where: { id: ctx.customerId }, select: { customerCode: true } }));
    const supplier = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId }, select: { supplierCode: true, supplierName: true } }));
    const shop = await asSystem(() => prisma.shop.findUniqueOrThrow({ where: { id: ctx.shopId }, select: { shopNumber: true } }));

    // 1. Checked row by row: two good, one dated on the books start, one for a customer that does not exist.
    const rows = [
      { party: customer.customerCode, number: 'OLD/0912', date: shift(today, -40), dueDate: shift(today, -10), amount: '12,500' },
      { shop: shop.shopNumber, party: customer.customerCode.toLowerCase(), number: 'OLD/0950', date: dmy(shift(today, -5)), dueDate: shift(today, 25), amount: 800 },
    ];
    const badRows = [...rows, { party: customer.customerCode, number: 'OLD/1001', date: today, amount: '10' }, { party: 'NOBODY', number: 'OLD/1002', date: shift(today, -3), amount: '10' }];
    const preview = ok<Preview>(await api.post('/api/v1/accounting/opening-invoices/preview').send({ kind: 'INVOICE', rows: badRows }));
    expect([preview.booksStart, preview.blocker]).toEqual([today, null]);
    expect(preview.summary).toEqual({ rows: 4, ready: 2, withProblems: 2, total: '13300.00' });
    expect(preview.rows.map((r) => [r.partyId, r.amount])).toEqual([[ctx.customerId, '12500.00'], [ctx.customerId, '800.00'], [ctx.customerId, '10'], [null, '10']]);
    expect(preview.rows[2].errors).toEqual([`The date must be before the books start (${today}); later documents are entered as usual`]);
    expect(preview.rows[3].errors[0]).toMatch(/^No customer NOBODY at /);

    // 2. An upload with problems takes nothing on.
    const refused = await api.post('/api/v1/accounting/opening-invoices').send({ kind: 'INVOICE', rows: badRows });
    expect(refused.status).toBe(400);
    expect(messageOf(refused)).toBe('2 of 4 rows have problems: correct them and check the file again');
    expect(await asSystem(() => prisma.invoiceHeader.count({ where: { shopId: ctx.shopId, isOpening: true } }))).toBe(0);

    // 3. Taken on: each an issued invoice with its own date and due date, posted on the books start.
    const imported = ok<Imported>(await api.post('/api/v1/accounting/opening-invoices').send({ kind: 'INVOICE', rows }));
    expect([imported.created, imported.total, imported.documents.map((d) => d.number)]).toEqual([2, '13300.00', ['OLD/0912', 'OLD/0950']]);
    const [first, second] = imported.documents;
    const header = await asSystem(() => prisma.invoiceHeader.findUniqueOrThrow({ where: { id: first.id } }));
    expect([header.status, header.isOpening, header.invoiceDate.toISOString().slice(0, 10), header.dueDate!.toISOString().slice(0, 10), Number(header.totalValue), Number(header.taxAmount), header.currency]).toEqual(['ISSUED', true, shift(today, -40), shift(today, -10), 12500, 0, 'INR']);
    const voucher = await asSystem(() => prisma.glVoucher.findFirstOrThrow({ where: { sourceType: 'INVOICE', sourceId: first.id }, include: { entries: true } }));
    expect(voucher.postingDate.toISOString().slice(0, 10)).toBe(today);
    expect(voucher.entries.map((e) => [e.accountId, Number(e.debit), Number(e.credit), e.partyId]).sort()).toEqual(
      [
        [accounts.debtors, 12500, 0, ctx.customerId],
        [accounts.temporary_opening, 0, 12500, null],
      ].sort(),
    );
    expect(await accountBalance(app, ctx.companyId, accounts.debtors)).toBe('13300.00');

    // 4. They age from their due dates, and take payments.
    const aging = ok<Aging>(await api.get('/api/v1/accounting/reports/aging').query({ side: 'RECEIVABLE', detail: 'true' }));
    const row = aging.rows.find((r) => r.partyId === ctx.customerId)!;
    expect(row.total).toBe('13300.00');
    expect(row.documents!.map((d) => [d.number, d.days])).toEqual([
      ['OLD/0912', 10],
      ['OLD/0950', -25],
    ]);
    ok(await api.post('/api/v1/payments').send({ invoiceId: first.id, amount: 2500, method: 'UPI' }));
    expect((await asSystem(() => prisma.invoiceHeader.findUniqueOrThrow({ where: { id: first.id } }))).status).toBe('PARTIALLY_PAID');
    expect(await accountBalance(app, ctx.companyId, accounts.debtors)).toBe('10800.00');

    // 5. The same numbers again are refused.
    const again = ok<Preview>(await api.post('/api/v1/accounting/opening-invoices/preview').send({ kind: 'INVOICE', rows: rows.slice(0, 1) }));
    expect(again.rows[0].errors).toEqual([`Invoice number OLD/0912 is already used at ${(await asSystem(() => prisma.shop.findUniqueOrThrow({ where: { id: ctx.shopId } }))).shopName}`]);

    // 6. A bill: numbered from the bill series, keeping the supplier's number, Dr Temporary Opening / Cr Creditors.
    const bills = ok<Imported>(await api.post('/api/v1/accounting/opening-invoices').send({ kind: 'BILL', rows: [{ party: supplier.supplierCode, number: 'KM/24-25/101', date: shift(today, -60), dueDate: shift(today, -30), amount: '5000.00' }] }));
    const bill = await asSystem(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: bills.documents[0].id } }));
    expect([bill.isOpening, bill.status, bill.supplierInvoiceNumber, bill.billNumber === bills.documents[0].number, bill.billNumber !== 'KM/24-25/101', Number(bill.totalValue)]).toEqual([true, 'ISSUED', 'KM/24-25/101', true, true, 5000]);
    expect(await accountBalance(app, ctx.companyId, accounts.creditors)).toBe('-5000.00');
    ok(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 1000, method: 'UPI' }));
    expect(await accountBalance(app, ctx.companyId, accounts.creditors)).toBe('-4000.00');
    const twice = ok<Preview>(await api.post('/api/v1/accounting/opening-invoices/preview').send({ kind: 'BILL', rows: [{ party: supplier.supplierCode, number: 'km 24 25 101', date: shift(today, -60), amount: '1' }] }));
    expect(twice.rows[0].errors).toEqual([`${supplier.supplierName}'s invoice km 24 25 101 is already recorded as bill ${bill.billNumber}`]);

    // 7. Not sales, not GST, not counted again by the opening balance tool, and not reposted.
    const from = shift(today, -90);
    const sales = ok<{ rows: { number: string }[] }>(await api.get(`/api/v1/accounting/gst-reports/sales-register?from=${from}&to=${today}`));
    expect(sales.rows.map((r) => r.number)).not.toContain('OLD/0912');
    const purchases = ok<{ rows: { number: string }[] }>(await api.get(`/api/v1/accounting/gst-reports/purchase-register?from=${from}&to=${today}`));
    expect(purchases.rows.map((r) => r.number)).not.toContain(bill.billNumber);
    const proposal = ok<{ sections: { key: string; lines: { partyId: string | null }[] }[] }>(await api.get('/api/v1/accounting/opening-balances'));
    expect(proposal.sections.find((s) => s.key === 'RECEIVABLES')!.lines.filter((l) => l.partyId === ctx.customerId)).toEqual([]);
    expect(proposal.sections.find((s) => s.key === 'PAYABLES')!.lines.filter((l) => l.partyId === ctx.supplierId)).toEqual([]);
    const repost = ok<{ canRepost: boolean; problem: string | null }>(await api.get(`/api/v1/accounting/reposts/preview?documentType=INVOICE&documentId=${first.id}`));
    expect([repost.canRepost, repost.problem]).toEqual([false, 'it is an opening invoice from the previous system, posted against Temporary Opening']);

    // 8. Voiding one reverses its voucher.
    ok(await api.post(`/api/v1/invoices/${second.id}/void`).send({ reason: 'Settled before the cut-over' }));
    expect(await accountBalance(app, ctx.companyId, accounts.debtors)).toBe('10000.00');
    expect(await accountBalance(app, ctx.companyId, accounts.temporary_opening)).toBe('-7500.00');

    // 9. Listed with what is still open; the ledger stays healthy.
    const listed = ok<Listed[]>(await api.get('/api/v1/accounting/opening-invoices').query({ kind: 'INVOICE' }));
    expect(listed.map((l) => [l.number, l.status, l.amount, l.open])).toEqual([
      ['OLD/0912', 'PARTIALLY_PAID', '12500.00', '10000.00'],
      ['OLD/0950', 'VOID', '800.00', '0.00'],
    ]);
    const listedBills = ok<Listed[]>(await api.get('/api/v1/accounting/opening-invoices').query({ kind: 'BILL' }));
    expect(listedBills.map((l) => [l.number, l.reference, l.open])).toEqual([[bill.billNumber, 'KM/24-25/101', '4000.00']]);
    const health = ok<{ status: string; checks: { key: string; ok: boolean }[] }>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.filter((c) => !c.ok)).toEqual([]);
    expect(health.status).toBe('OK');
  });
});
