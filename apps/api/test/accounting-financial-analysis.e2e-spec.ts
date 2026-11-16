import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type ProfitRow = { id: string | null; name: string; depth: number; income: string; directExpense: string; grossProfit: string; indirectExpense: string; netProfit: string; netMargin: string | null };
type Profitability = { dimension: string; rows: ProfitRow[]; total: Omit<ProfitRow, 'id' | 'name' | 'depth'> };
type Section = { key: string; rows: { code: string; name: string; amounts: string[] }[]; total: string[] };
type BranchStatement = { statement: string; columns: { shopId: string | null; label: string; total?: boolean }[]; sections: Section[]; netProfit?: string[]; provisionalProfit?: string[]; difference?: string[] };
type Ratios = {
  columns: { label: string }[];
  ratios: { key: string; values: { value: string | null; reason?: string }[] }[];
  inputs: Record<string, string | number>[];
  missing: string[];
};

/**
 * Financial analysis (accounting roadmap slice 8.1a): profitability by shop and by cost center, the profit and loss and
 * balance sheet with a column per shop, and the financial ratios, all read from the ledger.
 */
describe('Financial analysis (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  it('reads profit by shop and cost center, statements by shop, and the ratios from the books', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const tag = uniqueCode('FA');
    // A second shop before the books are set up, so it has a cost center of its own.
    const shopB = ok<{ id: string }>(
      await api.post('/api/v1/shops').send({ shopNumber: `B-${tag}`.slice(0, 20), shopName: `Store B ${tag}`, address: 'B Market Street', contactPerson: 'Store B lead', mobile: '+919000000002', email: `store-b-${tag.toLowerCase()}@e2e.local` }),
    ).id;
    const { accounts } = await activateBooks(app, ctx);
    const bank = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.code === '1121')!.id;
    const centers = ok<{ id: string; parentId: string | null; shopId: string | null }[]>(await api.get('/api/v1/accounting/cost-centers'));
    const top = centers.find((c) => !c.parentId)!;
    const centerOf = (shopId: string) => centers.find((c) => c.shopId === shopId)!;
    // Lines name a cost center that is not a group: a head office one under the top.
    const office = ok<{ id: string }>(await api.post('/api/v1/accounting/cost-centers').send({ parentId: top.id, code: 'HO', name: 'Head office' }));

    const journal = async (lines: Record<string, unknown>[]) => {
      const draft = ok<{ id: string }>(await api.post('/api/v1/accounting/journal-entries').send({ remarks: 'Analysis test', lines }));
      ok(await api.post(`/api/v1/accounting/journal-entries/${draft.id}/submit`).send({}));
    };
    // Share capital 5,00,000 and a loan of 2,00,000 into the bank: company-wide, no shop.
    await journal([{ accountId: bank, debit: 500000 }, { accountId: accounts.share_capital, credit: 500000 }]);
    await journal([{ accountId: bank, debit: 200000 }, { accountId: accounts.secured_loans, credit: 200000 }]);
    // Shop A sells 1,00,000 on credit; shop B 40,000 for cash.
    ok(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Supply', quantity: 1, unitPrice: 100000, gstRate: 0 }] }));
    await journal([{ accountId: accounts.cash, debit: 40000 }, { accountId: accounts.sales, credit: 40000, shopId: shopB }]);
    // Shop A: cost of goods 60,000; rent 10,000 billed by a supplier; telephone 5,000 charged to head office.
    await journal([{ accountId: accounts.cost_of_goods_sold, debit: 60000, shopId: ctx.shopId }, { accountId: bank, credit: 60000 }]);
    ok(await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('RENT'), items: [{ description: 'Rent', accountId: accounts.office_rent, quantity: 1, unitCost: 10000, gstRate: 0 }] }));
    await journal([{ accountId: accounts.telephone, debit: 5000, shopId: ctx.shopId, costCenterId: office.id }, { accountId: bank, credit: 5000 }]);
    // Shop B: rent 15,000.
    await journal([{ accountId: accounts.office_rent, debit: 15000, shopId: shopB }, { accountId: bank, credit: 15000 }]);

    // Profitability by shop: A sold 1,00,000, cost 60,000, spent 15,000; B sold 40,000 and spent 15,000.
    const byShop = ok<Profitability>(await api.get('/api/v1/accounting/reports/profitability?dimension=SHOP'));
    const shopRow = (id: string) => byShop.rows.find((r) => r.id === id)!;
    expect(shopRow(ctx.shopId)).toMatchObject({ income: '100000.00', directExpense: '60000.00', grossProfit: '40000.00', indirectExpense: '15000.00', netProfit: '25000.00', netMargin: '25.00' });
    expect(shopRow(shopB)).toMatchObject({ income: '40000.00', directExpense: '0.00', grossProfit: '40000.00', indirectExpense: '15000.00', netProfit: '25000.00', netMargin: '62.50' });
    // Every income and expense line names a shop, so there is no "not assigned" row.
    expect(byShop.rows.some((r) => r.id === null)).toBe(false);
    expect(byShop.total).toMatchObject({ income: '140000.00', directExpense: '60000.00', grossProfit: '80000.00', indirectExpense: '30000.00', netProfit: '50000.00', netMargin: '35.71' });

    // By cost center: the telephone line names head office; the rest go to each shop's; the top one carries them all.
    const byCenter = ok<Profitability>(await api.get('/api/v1/accounting/reports/profitability?dimension=COST_CENTER'));
    const centerRow = (id: string) => byCenter.rows.find((r) => r.id === id)!;
    expect(centerRow(top.id)).toMatchObject({ depth: 0, income: '140000.00', netProfit: '50000.00' });
    expect(centerRow(office.id)).toMatchObject({ depth: 1, income: '0.00', indirectExpense: '5000.00', netProfit: '-5000.00', netMargin: null });
    expect(centerRow(centerOf(ctx.shopId).id)).toMatchObject({ income: '100000.00', indirectExpense: '10000.00', netProfit: '30000.00' });
    expect(centerRow(centerOf(shopB).id)).toMatchObject({ income: '40000.00', netProfit: '25000.00' });
    expect(byCenter.total.netProfit).toBe('50000.00');

    // Profit and loss by shop: a column each and the total.
    const pnl = ok<BranchStatement>(await api.get('/api/v1/accounting/reports/branch-statements?statement=PROFIT_AND_LOSS'));
    // Shops come in shop-number order; only income and expense lines decide the columns, so the bank adds none.
    const at = (columns: BranchStatement['columns'], shopId: string | null) => columns.findIndex((c) => c.shopId === shopId && !c.total);
    const [pa, pb] = [at(pnl.columns, ctx.shopId), at(pnl.columns, shopB)];
    expect([pnl.columns.length, pa >= 0, pb >= 0, at(pnl.columns, null)]).toEqual([3, true, true, -1]);
    expect(pnl.columns[2]).toMatchObject({ label: 'Total', total: true });
    const inColumns = (values: string[], a: number, b: number) => [values[a], values[b], values[2]];
    expect(inColumns(pnl.netProfit!, pa, pb)).toEqual(['25000.00', '25000.00', '50000.00']);
    const income = pnl.sections.find((s) => s.key === 'income')!;
    expect(inColumns(income.total, pa, pb)).toEqual(['100000.00', '40000.00', '140000.00']);
    expect(inColumns(income.rows.find((r) => r.code === '4101')!.amounts, pa, pb)).toEqual(['100000.00', '40000.00', '140000.00']);

    // Balance sheet by shop, as at today: the bank, loan and capital are nobody's shop; the total balances.
    const bs = ok<BranchStatement>(await api.get(`/api/v1/accounting/reports/branch-statements?statement=BALANCE_SHEET&to=${today}`));
    expect(bs.columns.slice(2).map((c) => c.label)).toEqual(['Not assigned to a shop', 'Total']);
    const [ba, bb] = [at(bs.columns, ctx.shopId), at(bs.columns, shopB)];
    expect(bs.columns[bb].label).toBe(`Store B ${tag}`);
    /** A row of figures in the order shop A, shop B, not assigned, total. */
    const ordered = (values: string[]) => [values[ba], values[bb], values[2], values[3]];
    const total = (key: string) => ordered(bs.sections.find((s) => s.key === key)!.total);
    // Bank 6,20,000 and cash 40,000 company-wide; shop A's debtors 1,00,000.
    expect(total('asset')).toEqual(['100000.00', '0.00', '660000.00', '760000.00']);
    // Shop A owes its landlord 10,000; the loan is company-wide.
    expect(total('liability')).toEqual(['10000.00', '0.00', '200000.00', '210000.00']);
    expect(total('equity')).toEqual(['0.00', '0.00', '500000.00', '500000.00']);
    expect(ordered(bs.provisionalProfit!)).toEqual(['25000.00', '25000.00', '0.00', '50000.00']);
    expect(ordered(bs.difference!)).toEqual(['65000.00', '-25000.00', '-40000.00', '0.00']);

    // The ratios for this fiscal year (the books started today, so every opening balance is nil).
    const ratios = ok<Ratios>(await api.get('/api/v1/accounting/reports/financial-ratios'));
    expect(ratios.columns).toHaveLength(1);
    expect(ratios.missing).toEqual([]);
    const value = (key: string) => ratios.ratios.find((r) => r.key === key)!.values[0];
    expect(ratios.inputs[0]).toMatchObject({ currentAssets: '760000.00', currentLiabilities: '10000.00', loans: '200000.00', equity: '550000.00', netProfit: '50000.00', purchasesOnCredit: '10000.00' });
    expect(value('CURRENT_RATIO').value).toBe('76.00');
    expect(value('QUICK_RATIO').value).toBe('76.00');
    expect(value('CASH_RATIO').value).toBe('66.00');
    expect(value('DEBT_EQUITY').value).toBe('0.36');
    expect(value('GROSS_MARGIN').value).toBe('57.14');
    expect(value('NET_MARGIN').value).toBe('35.71');
    // Average assets 3,80,000; average equity 2,75,000; average debtors 50,000; average creditors 5,000.
    expect(value('RETURN_ON_ASSETS').value).toBe('13.16');
    expect(value('RETURN_ON_EQUITY').value).toBe('18.18');
    expect(value('DEBTOR_TURNOVER').value).toBe('2.80');
    expect(value('DEBTOR_DAYS').value).toBe((Number(ratios.inputs[0].days) / 2.8).toFixed(2));
    expect(value('CREDITOR_TURNOVER').value).toBe('2.00');
    expect(value('INVENTORY_TURNOVER')).toEqual({ value: null, reason: 'No stock' });
    expect(value('FIXED_ASSET_TURNOVER')).toEqual({ value: null, reason: 'No fixed assets' });

    // CSVs.
    const ratiosCsv = await api.get('/api/v1/accounting/reports/financial-ratios/csv');
    expect(ratiosCsv.status).toBe(200);
    expect(ratiosCsv.text).toContain('"Current ratio","Current assets ÷ current liabilities","76"');
    const profitCsv = await api.get('/api/v1/accounting/reports/profitability/csv?dimension=SHOP');
    expect(profitCsv.text).toContain('"Total","140000","60000","80000","30000","50000","35.71"');
    const bsCsv = await api.get(`/api/v1/accounting/reports/branch-statements/csv?statement=BALANCE_SHEET&to=${today}`);
    expect(bsCsv.text).toMatch(/"Total assets","(100000","0|0","100000)","660000","760000"/);

    // More than five fiscal years side by side is refused.
    expect((await api.get('/api/v1/accounting/reports/financial-ratios?from=2019-04-01&to=2026-03-31')).status).toBe(400);
  });
});
