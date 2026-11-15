import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { LedgerHealthService } from '../src/modules/accounting/health/ledger-health.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * Foreign-currency purchases (accounting roadmap slice 6.1c): a USD bill at the company's rate posted to the books in
 * rupees; supplier payments at their own rates taking Creditors off at the bill's, the difference a realized exchange
 * gain or loss; a bill paid in odd parts settling to the paisa; a USD bill for a goods receipt clearing Stock Received
 * But Not Billed at the receipt's rupee value with the difference as purchase variance; an import's GST as IGST; TDS,
 * payment entries and returns kept off foreign-currency bills; the ledger health check and purchase register in rupees.
 */
describe('Foreign-currency purchases (e2e)', () => {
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
  const voucherLines = async (companyId: string, sourceType: string, sourceId: string) => {
    const voucher = await asSystem(() =>
      prisma.glVoucher.findFirstOrThrow({ where: { companyId, sourceType, sourceId, sourceEvent: 'POST' }, include: { entries: { include: { account: { select: { templateKey: true, code: true } } } } } }),
    );
    return voucher.entries.map((e) => [e.account.templateKey ?? e.account.code, e.debit.toFixed(2), e.credit.toFixed(2)]).sort();
  };

  async function receive(ctx: WorkflowContext, supplierName: string, quantity: number, rate: number) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: rate })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    return gr.id;
  }

  it('posts USD bills and supplier payments in rupees with realized exchange gains and losses', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const chart = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts'));
    const bank = chart.find((a) => a.code === '1121')!;
    ok(await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'NEFT', type: 'BANK', accountId: bank.id }));
    ok(await api.post('/api/v1/accounting/exchange-rates').send({ currency: 'USD', rateDate: today, rate: 83 }));
    const supplier = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('IMP'), supplierName: `Overseas Vendor ${uniqueCode('')}`, country: 'United States' } }),
    );
    const lines = (sourceType: string, sourceId: string) => voucherLines(ctx.companyId, sourceType, sourceId);
    const creditorsOf = async () => {
      const [row] = await asSystem(() =>
        prisma.$queryRaw<{ balance: string }[]>`SELECT coalesce(sum(e.debit) - sum(e.credit), 0)::text AS balance FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id WHERE e.company_id = ${ctx.companyId}::uuid AND a.template_key = 'creditors' AND e.party_id = ${supplier.id}::uuid`,
      );
      return Number(row.balance).toFixed(2);
    };
    const bill = (body: Record<string, unknown>) =>
      api.post('/api/v1/supplier-bills').send({ supplierId: supplier.id, shopId: ctx.shopId, billDate: today, items: [{ description: 'Software licence', accountId: accounts.office_rent, quantity: 1, unitCost: 1000, gstRate: 0 }], ...body });

    // A USD bill at the company's rate (83): the expense and Creditors in rupees.
    const first = ok<{ id: string; currency: string; fxRateUsed: string; totalValue: string }>(await bill({ currency: 'usd', supplierInvoiceNumber: uniqueCode('US') }));
    expect([first.currency, Number(first.fxRateUsed), Number(first.totalValue)]).toEqual(['USD', 83, 1000]);
    expect(await lines('SUPPLIER_BILL', first.id)).toEqual([
      ['creditors', '0.00', '83000.00'],
      ['office_rent', '83000.00', '0.00'],
    ]);

    // Paid in part at 83.50: the bank gives 50,100, Creditors comes off at 83 (49,800), a loss of 300.
    const loss = ok<{ id: string; fxRateUsed: string }>(await api.post('/api/v1/supplier-payments').send({ supplierBillId: first.id, amount: 600, method: 'NEFT', paymentDate: today, exchangeRate: 83.5 }));
    expect(Number(loss.fxRateUsed)).toBe(83.5);
    expect(await lines('SUPPLIER_PAYMENT', loss.id)).toEqual([
      ['1121', '0.00', '50100.00'],
      ['creditors', '49800.00', '0.00'],
      ['exchange_gain_loss', '300.00', '0.00'],
    ]);

    // Kept off it while open: payment entries (refused, not offered).
    const entry = await api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'PAY', partyId: supplier.id, shopId: ctx.shopId, method: 'NEFT', amount: 10, postingDate: today, allocations: [{ documentType: 'SUPPLIER_BILL', documentId: first.id, amount: 10 }] });
    expect(entry.status).toBe(400);
    expect(messageOf(entry)).toMatch(/A payment entry cannot be applied/);

    // The rest at 82: a gain of 400, and the bill's Creditors is nothing.
    const gain = ok<{ id: string }>(await api.post('/api/v1/supplier-payments').send({ supplierBillId: first.id, amount: 400, method: 'NEFT', paymentDate: today, exchangeRate: 82 }));
    expect(await lines('SUPPLIER_PAYMENT', gain.id)).toEqual([
      ['1121', '0.00', '32800.00'],
      ['creditors', '33200.00', '0.00'],
      ['exchange_gain_loss', '0.00', '400.00'],
    ]);
    expect(await creditorsOf()).toBe('0.00');

    // Odd parts: 100.01 USD at 83.3333 (8,334.16) paid 33.33 + 33.33 + 33.35 at 84: Creditors settles to the paisa.
    const odd = ok<{ id: string }>(await bill({ currency: 'USD', exchangeRate: 83.3333, supplierInvoiceNumber: uniqueCode('US'), items: [{ description: 'Support', accountId: accounts.office_rent, quantity: 1, unitCost: 100.01, gstRate: 0 }] }));
    expect(await lines('SUPPLIER_BILL', odd.id)).toContainEqual(['creditors', '0.00', '8334.16']);
    for (const amount of [33.33, 33.33, 33.35]) ok(await api.post('/api/v1/supplier-payments').send({ supplierBillId: odd.id, amount, method: 'NEFT', paymentDate: today, exchangeRate: 84 }));
    expect(await creditorsOf()).toBe('0.00');

    // An import's GST is IGST (inter-state), in rupees; a TDS section is refused on a foreign-currency bill.
    const taxed = ok<{ id: string; billNumber: string; totalIgst: string; totalCgst: string }>(await bill({ currency: 'USD', supplierInvoiceNumber: uniqueCode('US'), reverseCharge: true, items: [{ description: 'Consulting', accountId: accounts.office_rent, quantity: 1, unitCost: 100, gstRate: 18 }] }));
    expect([Number(taxed.totalIgst), Number(taxed.totalCgst)]).toEqual([18, 0]);
    expect(await lines('SUPPLIER_BILL', taxed.id)).toEqual(expect.arrayContaining([['input_igst_rcm', '1494.00', '0.00'], ['output_igst_rcm', '0.00', '1494.00'], ['creditors', '0.00', '8300.00']]));
    // The purchase register (and so GSTR-3B) has it in rupees.
    const register = ok<{ rows: { number: string; taxable: string; igst: string }[] }>(await api.get(`/api/v1/accounting/gst-reports/purchase-register?from=${today}&to=${today}`));
    expect(register.rows.find((r) => r.number === taxed.billNumber)).toMatchObject({ taxable: '8300.00', igst: '1494.00' });
    const { sections } = ok<{ sections: { id: string }[] }>(await api.get('/api/v1/accounting/tds'));
    const tds = await bill({ currency: 'USD', supplierInvoiceNumber: uniqueCode('US'), tdsSectionId: sections[0].id });
    expect(tds.status).toBe(400);
    expect(messageOf(tds)).toMatch(/TDS/);

    // A rupee bill is unchanged.
    const inr = ok<{ id: string; currency: string | null; fxRateUsed: string | null }>(await bill({ supplierInvoiceNumber: uniqueCode('IN') }));
    expect(inr.fxRateUsed).toBeNull();
    expect(await lines('SUPPLIER_BILL', inr.id)).toEqual([
      ['creditors', '0.00', '1000.00'],
      ['office_rent', '1000.00', '0.00'],
    ]);

    // The ledger health check agrees, open foreign bills counted in rupees.
    const health = await app.get(LedgerHealthService).run(ctx.companyId, 'MANUAL');
    expect(health.checks.find((c) => c.key === 'payables_match')).toMatchObject({ ok: true });
  });

  it('bills a goods receipt in USD, clearing received-not-billed at the receipt’s rupee value', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    ok(await api.post('/api/v1/accounting/exchange-rates').send({ currency: 'USD', rateDate: today, rate: 83 }));
    const supplier = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));

    // Received 10 at ₹830 (₹8,300).
    const gr = await receive(ctx, supplier.supplierName, 10, 830);
    const preview = ok<{ receiptValue: string; varianceAmount: string; totals: { taxableValue: string } }>(
      await api.post(`/api/v1/supplier-bills/from-gr/${gr}/preview`).send({ supplierId: ctx.supplierId, currency: 'USD', lines: [] }),
    );
    // Unpriced lines default to the receipt's price in dollars (830 / 83 = 10).
    expect([preview.totals.taxableValue, preview.receiptValue, preview.varianceAmount].map(Number)).toEqual([100, 8300, 0]);
    const grItem = await asSystem(() => prisma.goodsReceiptItem.findFirstOrThrow({ where: { grHeaderId: gr } }));
    const fromReceipt = (unitCost: number) =>
      api.post(`/api/v1/supplier-bills/from-gr/${gr}`).send({ supplierId: ctx.supplierId, billDate: today, currency: 'USD', supplierInvoiceNumber: uniqueCode('US'), lines: [{ grItemId: grItem.id, unitCost, gstRate: 0 }] });
    // Over-billing compares in rupees: $10.10 each at 83 is ₹8,383, more than the receipt with no allowance.
    const over = await fromReceipt(10.1);
    expect(over.status).toBe(400);
    expect(messageOf(over)).toMatch(/8383\.00 INR \(101\.00 USD\) before GST, more than the receipt's 8300\.00/);
    // $9.90 each at 83 is ₹8,217: ₹83 under the receipt, to purchase variance, and received-not-billed clears at ₹8,300.
    const billed = ok<{ id: string; varianceAmount: string; currency: string; fxRateUsed: string }>(await fromReceipt(9.9));
    expect([billed.currency, Number(billed.fxRateUsed), Number(billed.varianceAmount)]).toEqual(['USD', 83, -83]);
    expect(await voucherLines(ctx.companyId, 'SUPPLIER_BILL', billed.id)).toEqual([
      ['creditors', '0.00', '8217.00'],
      ['purchase_variance', '0.00', '83.00'],
      ['stock_received_not_billed', '8300.00', '0.00'],
    ]);
    // Received-not-billed is clear; the supplier's account matches its open bill in rupees.
    const [srbnb] = await asSystem(() =>
      prisma.$queryRaw<{ balance: string }[]>`SELECT coalesce(sum(e.debit) - sum(e.credit), 0)::text AS balance FROM gl_entries e JOIN gl_accounts a ON a.id = e.account_id WHERE e.company_id = ${ctx.companyId}::uuid AND a.template_key = 'stock_received_not_billed'`,
    );
    expect(Number(srbnb.balance)).toBe(0);
    const health = await app.get(LedgerHealthService).run(ctx.companyId, 'MANUAL');
    expect(health.checks.find((c) => c.key === 'payables_match')).toMatchObject({ ok: true });
  });
});
