import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type ChargeResult = { charged: number; skipped: number; failed: number; results: { invoiceId: string; status: string; detail: string | null; debitNoteNumber?: string; fee?: string; total?: string }[] };
type Preview = { rows: { invoiceId: string; eligible: boolean; reason: string | null; fee: string; daysOverdue: number }[] };
type Order = {
  id: string;
  orderNumber: string;
  status: string;
  total: string;
  suppliers: { supplierId: string; total: string; paymentEntryNumber: string | null; paymentEntryStatus: string | null; bills: { supplierBillId: string; amount: string }[] }[];
};

const daysFrom = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Late fees and payment orders (accounting roadmap slice 3.4c): an overdue
 * invoice is charged a fixed fee plus interest as a debit note, at most once
 * every 30 days even when two charges race; a payment order pays picked supplier
 * bills with one payment entry per supplier, all or nothing, and exports a bank file.
 */
describe('Late fees and payment orders (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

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

  it('charges late fees as debit notes, once per 30 days, and not twice when racing', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const invoice = async (dueInDays: number) =>
      ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 10000, invoiceDate: today, dueDate: daysFrom(today, dueInDays) }));
    const overdue = await invoice(-40);
    const recent = await invoice(-3);
    const racing = await invoice(-60);

    // Nothing is set up yet: no fee.
    const before = ok<Preview>(await api.get('/api/v1/accounting/late-fees/preview'));
    expect(before.rows.find((r) => r.invoiceId === overdue.id)).toMatchObject({ eligible: false, reason: 'No late fee is set up', daysOverdue: 40 });

    await api.patch('/api/v1/accounting/settings').send({ lateFeeFixed: 100, lateFeeAnnualPercent: 18, lateFeeGraceDays: 7, lateFeeGstRate: 18 }).expect(200);
    const preview = ok<Preview>(await api.get('/api/v1/accounting/late-fees/preview'));
    // 100 + 10000 × 18% × 40/365 = 297.26
    expect(preview.rows.find((r) => r.invoiceId === overdue.id)).toMatchObject({ eligible: true, fee: '297.26' });
    expect(preview.rows.find((r) => r.invoiceId === recent.id)).toMatchObject({ eligible: false, reason: 'Within the 7 grace days' });

    const debtorsBefore = Number(await accountBalance(app, ctx.companyId, accounts.debtors));
    const charged = ok<ChargeResult>(await api.post('/api/v1/accounting/late-fees').send({ invoiceIds: [overdue.id, recent.id] }));
    expect(charged).toMatchObject({ charged: 1, skipped: 1, failed: 0 });
    const fee = charged.results.find((r) => r.invoiceId === overdue.id)!;
    expect(fee).toMatchObject({ status: 'CHARGED', fee: '297.26' });
    expect(fee.debitNoteNumber).toMatch(/DN/);
    // The debit note carries GST on the fee and posts to Debtors.
    expect(Number(fee.total)).toBeCloseTo(297.26 * 1.18, 1);
    expect(Number(await accountBalance(app, ctx.companyId, accounts.debtors))).toBeCloseTo(debtorsBefore + Number(fee.total), 2);
    const note = await TenantContext.runWithSystemAccess(() => prisma.invoiceHeader.findFirst({ where: { invoiceNumber: fee.debitNoteNumber, shopId: ctx.shopId } }));
    expect(note).toMatchObject({ kind: 'DEBIT_NOTE', againstInvoiceId: overdue.id });

    // Not again within 30 days.
    const again = ok<ChargeResult>(await api.post('/api/v1/accounting/late-fees').send({ invoiceIds: [overdue.id] }));
    expect(again.results[0]).toMatchObject({ status: 'SKIPPED' });
    expect(again.results[0].detail).toMatch(/^Charged on/);

    // Two charges racing for one invoice: one debit note.
    const [a, b] = await Promise.all([
      api.post('/api/v1/accounting/late-fees').send({ invoiceIds: [racing.id] }),
      api.post('/api/v1/accounting/late-fees').send({ invoiceIds: [racing.id] }),
    ]);
    const outcomes = [ok<ChargeResult>(a), ok<ChargeResult>(b)].map((r) => r.results[0].status).sort();
    expect(outcomes).toEqual(['CHARGED', 'SKIPPED']);
    const charges = await TenantContext.runWithSystemAccess(() => prisma.lateFeeCharge.count({ where: { invoiceId: racing.id } }));
    expect(charges).toBe(1);

    const list = ok<{ invoiceId: string; fee: string; debitNoteNumber: string }[]>(await api.get('/api/v1/accounting/late-fees'));
    expect(list.map((l) => l.invoiceId).sort()).toEqual([overdue.id, racing.id].sort());
  });

  it('pays supplier bills by payment order: one entry per supplier, all or nothing, with a bank file', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const second = await TenantContext.runWithSystemAccess(() =>
      prisma.supplier.create({
        data: {
          companyId: ctx.companyId,
          supplierCode: uniqueCode('SUP'),
          supplierName: 'Second Supplier',
          legacyBankAccounts: { create: { id: crypto.randomUUID(), accountName: 'Second Supplier Pvt Ltd', bankName: 'State Bank', accountNumber: '000123456789', ifsc: 'SBIN0001234', isPrimary: true } },
        },
      }),
    );
    const bill = async (supplierId: string, amount: number) =>
      ok<{ id: string; billNumber: string }>(
        await api.post('/api/v1/supplier-bills').send({ supplierId, shopId: ctx.shopId, billDate: today, items: [{ description: 'Rent', accountId: accounts.office_rent, quantity: 1, unitCost: amount, gstRate: 0 }] }),
      );
    const b1 = await bill(ctx.supplierId, 1000);
    const b2 = await bill(ctx.supplierId, 500);
    const b3 = await bill(second.id, 2000);
    const creditors = () => accountBalance(app, ctx.companyId, accounts.creditors);
    expect(await creditors()).toBe('-3500.00');

    const payable = ok<{ supplierBillId: string; open: string; inDraftOrder: string | null }[]>(await api.get('/api/v1/accounting/payment-orders/payable'));
    expect(payable.filter((p) => [b1.id, b2.id, b3.id].includes(p.supplierBillId))).toHaveLength(3);

    // Paying more than is open is refused.
    expect((await api.post('/api/v1/accounting/payment-orders').send({ method: 'Bank transfer', lines: [{ supplierBillId: b2.id, amount: 500.01 }] })).status).toBe(400);
    const order = ok<Order>(
      await api.post('/api/v1/accounting/payment-orders').send({ method: 'Bank transfer', lines: [{ supplierBillId: b1.id }, { supplierBillId: b2.id, amount: 200 }, { supplierBillId: b3.id }] }),
    );
    expect(order).toMatchObject({ status: 'DRAFT', total: '3200.00' });
    expect(order.suppliers).toHaveLength(2);
    expect(order.orderNumber).toMatch(/PORD/);
    const marked = ok<{ supplierBillId: string; inDraftOrder: string | null }[]>(await api.get('/api/v1/accounting/payment-orders/payable'));
    expect(marked.find((p) => p.supplierBillId === b1.id)?.inDraftOrder).toBe(order.orderNumber);

    const paid = ok<Order>(await api.post(`/api/v1/accounting/payment-orders/${order.id}/submit`).send({}));
    expect(paid.status).toBe('SUBMITTED');
    for (const s of paid.suppliers) expect(s).toMatchObject({ paymentEntryStatus: 'SUBMITTED', paymentEntryNumber: expect.stringMatching(/PE/) });
    expect(paid.suppliers.find((s) => s.supplierId === ctx.supplierId)?.total).toBe('1200.00');
    expect(await creditors()).toBe('-300.00');
    const bills = await TenantContext.runWithSystemAccess(() => prisma.supplierBillHeader.findMany({ where: { id: { in: [b1.id, b2.id, b3.id] } }, select: { id: true, status: true, paidValue: true } }));
    const statusOf = new Map(bills.map((b) => [b.id, [b.status, b.paidValue.toFixed(2)]]));
    expect(statusOf.get(b1.id)).toEqual(['PAID', '1000.00']);
    expect(statusOf.get(b2.id)).toEqual(['PARTIALLY_PAID', '200.00']);
    expect(statusOf.get(b3.id)).toEqual(['PAID', '2000.00']);
    expect((await api.post(`/api/v1/accounting/payment-orders/${order.id}/submit`).send({})).status).toBe(409);
    expect((await api.post(`/api/v1/accounting/payment-orders/${order.id}/cancel`).send({})).status).toBe(409);

    // The bank file: one row per supplier.
    const csv = await api.get(`/api/v1/accounting/payment-orders/${order.id}/csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = csv.text.trim().split('\n');
    expect(lines[0]).toContain('"IFSC"');
    expect(lines).toHaveLength(3);
    expect(csv.text).toContain('"SBIN0001234"');
    expect(csv.text).toContain('"2000.00"');

    // At or above the approval threshold without an approver: nothing is paid, the order stays a draft.
    await api.patch('/api/v1/accounting/settings').send({ paymentApprovalThreshold: 250 }).expect(200);
    const big = await bill(second.id, 400);
    const next = ok<Order>(await api.post('/api/v1/accounting/payment-orders').send({ method: 'Bank transfer', lines: [{ supplierBillId: b2.id }, { supplierBillId: big.id }] }));
    expect(next.total).toBe('700.00');
    expect((await api.post(`/api/v1/accounting/payment-orders/${next.id}/submit`).send({})).status).toBe(400);
    expect(ok<Order>(await api.get(`/api/v1/accounting/payment-orders/${next.id}`)).status).toBe('DRAFT');
    const untouched = await TenantContext.runWithSystemAccess(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: b2.id }, select: { paidValue: true } }));
    expect(untouched.paidValue.toFixed(2)).toBe('200.00');
    expect(ok<Order>(await api.post(`/api/v1/accounting/payment-orders/${next.id}/cancel`).send({})).status).toBe('CANCELLED');
  });
});
