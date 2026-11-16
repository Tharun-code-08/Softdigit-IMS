import { Prisma } from '@prisma/client';
import { addToProfit, classifyChart, emptyProfit, fiscalYearColumns, isEmptyProfit, type PeriodFigures, profitView, ratioInputs, ratioValues, sumProfit } from './financial-analysis';
import type { ChartAccount } from './statement-builders';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const acc = (id: string, code: string, parentId: string | null, rootType: string, extra: Partial<ChartAccount> = {}): ChartAccount => ({
  id,
  code,
  name: id,
  parentId,
  rootType,
  accountType: null,
  isGroup: false,
  templateKey: null,
  ...extra,
});
const group = (id: string, code: string, parentId: string | null, rootType: string) => acc(id, code, parentId, rootType, { isGroup: true });

// The template's shape, with codes and names changed: classification goes by the seeded accounts, not by them.
const chart: ChartAccount[] = [
  group('assets', 'A', null, 'ASSET'),
  group('ca', 'A1', 'assets', 'ASSET'),
  group('recv', 'A11', 'ca', 'ASSET'),
  acc('debtors', 'A111', 'recv', 'ASSET', { accountType: 'RECEIVABLE', templateKey: 'debtors' }),
  acc('bank', 'A12', 'ca', 'ASSET', { accountType: 'BANK' }),
  acc('stock', 'A13', 'ca', 'ASSET', { accountType: 'STOCK', templateKey: 'stock_in_hand' }),
  group('fa', 'A2', 'assets', 'ASSET'),
  acc('machines', 'A21', 'fa', 'ASSET', { accountType: 'FIXED_ASSET' }),
  acc('accdep', 'A22', 'fa', 'ASSET', { accountType: 'ACCUMULATED_DEPRECIATION' }),
  group('liab', 'L', null, 'LIABILITY'),
  group('cl', 'L1', 'liab', 'LIABILITY'),
  acc('creditors', 'L11', 'cl', 'LIABILITY', { accountType: 'PAYABLE', templateKey: 'creditors' }),
  acc('gst', 'L12', 'cl', 'LIABILITY', { accountType: 'TAX' }),
  group('loans', 'L2', 'liab', 'LIABILITY'),
  acc('secured', 'L21', 'loans', 'LIABILITY', { templateKey: 'secured_loans' }),
  group('eq', 'E', null, 'EQUITY'),
  acc('capital', 'E1', 'eq', 'EQUITY', { accountType: 'EQUITY', templateKey: 'share_capital' }),
  group('inc', 'I', null, 'INCOME'),
  group('di', 'I1', 'inc', 'INCOME'),
  acc('sales', 'I11', 'di', 'INCOME', { templateKey: 'sales' }),
  group('ii', 'I2', 'inc', 'INCOME'),
  acc('interest', 'I21', 'ii', 'INCOME'),
  group('exp', 'X', null, 'EXPENSE'),
  group('de', 'X1', 'exp', 'EXPENSE'),
  acc('cogs', 'X11', 'de', 'EXPENSE', { accountType: 'COST_OF_GOODS_SOLD', templateKey: 'cost_of_goods_sold' }),
  group('ie', 'X2', 'exp', 'EXPENSE'),
  acc('rent', 'X21', 'ie', 'EXPENSE'),
];
const classes = classifyChart(chart);

/** Balances (debit positive) and period movements for a year. */
function figures(opening: Record<string, number>, closing: Record<string, number>, debits: Record<string, number>, credits: Record<string, number>): PeriodFigures {
  return { opening: (id) => D(opening[id] ?? 0), closing: (id) => D(closing[id] ?? 0), debits: (id) => D(debits[id] ?? 0), credits: (id) => D(credits[id] ?? 0) };
}

describe('financial analysis', () => {
  it('finds the groups through the accounts the template seeds under them', () => {
    expect([...classes.currentAssets].sort()).toEqual(['bank', 'debtors', 'stock']);
    expect([...classes.currentLiabilities].sort()).toEqual(['creditors', 'gst']);
    expect([...classes.loans]).toEqual(['secured']);
    expect([...classes.directIncome]).toEqual(['sales']);
    expect([...classes.directExpense]).toEqual(['cogs']);
    expect([...classes.fixedAssets].sort()).toEqual(['accdep', 'machines']);
    // Without the seeded account the group is empty, and the ratios that need it say so.
    const bare = classifyChart(chart.filter((a) => a.id !== 'secured'));
    expect(bare.loans.size).toBe(0);
  });

  it('works out the ratios for a year', () => {
    // A year: sales 12,00,000 (all on credit), interest 10,000; cost of goods 7,20,000, rent 1,20,000; purchases 7,50,000.
    const f = figures(
      { debtors: 150000, bank: 100000, stock: 200000, machines: 500000, accdep: -100000, creditors: -120000, gst: -20000, secured: -300000, capital: -410000 },
      { debtors: 250000, bank: 270000, stock: 230000, machines: 500000, accdep: -150000, creditors: -150000, gst: -30000, secured: -250000, capital: -410000, sales: -1200000, interest: -10000, cogs: 720000, rent: 120000 },
      { cogs: 720000, rent: 120000, debtors: 1200000, creditors: 720000 },
      { sales: 1200000, interest: 10000, creditors: 750000 },
    );
    const inputs = ratioInputs(classes, f, 365);
    expect([inputs.currentAssets, inputs.currentLiabilities, inputs.loans, inputs.equity, inputs.netProfit, inputs.purchasesOnCredit].map((d) => d.toFixed(2))).toEqual([
      '750000.00',
      '180000.00',
      '250000.00',
      '780000.00',
      '370000.00',
      '750000.00',
    ]);
    const r = ratioValues(inputs);
    expect(r.CURRENT_RATIO.value).toBe('4.17');
    expect(r.QUICK_RATIO.value).toBe('2.89');
    expect(r.CASH_RATIO.value).toBe('1.50');
    expect(r.DEBT_EQUITY.value).toBe('0.32');
    expect(r.GROSS_MARGIN.value).toBe('40.00');
    expect(r.NET_MARGIN.value).toBe('30.58');
    // Average assets (8,50,000 + 11,00,000) ÷ 2 = 9,75,000; average equity (4,10,000 + 7,80,000) ÷ 2 = 5,95,000.
    expect(r.RETURN_ON_ASSETS.value).toBe('37.95');
    expect(r.RETURN_ON_EQUITY.value).toBe('62.18');
    // Debtors average 2,00,000: turned 6 times, 60.83 days.
    expect([r.DEBTOR_TURNOVER.value, r.DEBTOR_DAYS.value]).toEqual(['6.00', '60.83']);
    // Creditors average 1,35,000 on 7,50,000 bought.
    expect([r.CREDITOR_TURNOVER.value, r.CREDITOR_DAYS.value]).toEqual(['5.56', '65.65']);
    // Stock averages 2,15,000 against 7,20,000 cost of goods.
    expect([r.INVENTORY_TURNOVER.value, r.INVENTORY_DAYS.value]).toEqual(['3.35', '108.96']);
    // Net fixed assets average 3,75,000.
    expect(r.FIXED_ASSET_TURNOVER.value).toBe('3.20');
  });

  it('says why a ratio cannot be worked out', () => {
    const empty = ratioValues(ratioInputs(classes, figures({}, { capital: -100000, bank: 100000 }, {}, {}), 30));
    expect(empty.CURRENT_RATIO).toEqual({ value: null, reason: 'No current liabilities' });
    expect(empty.GROSS_MARGIN).toEqual({ value: null, reason: 'No direct income' });
    expect(empty.DEBTOR_DAYS).toEqual({ value: null, reason: 'No debtors' });
    expect(empty.DEBT_EQUITY.value).toBe('0.00');
    const losses = ratioValues(ratioInputs(classes, figures({}, { capital: -1000, rent: 5000, bank: -4000 }, { rent: 5000 }, {}), 30));
    expect(losses.DEBT_EQUITY).toEqual({ value: null, reason: 'Equity is nil or negative' });
    expect(losses.RETURN_ON_EQUITY.reason).toBe('Equity is nil or negative');
  });

  it('splits a range into fiscal years, part years at either end', () => {
    expect(fiscalYearColumns(d('2026-04-01'), d('2027-03-31'), 4, 5)).toEqual([{ label: 'FY 2026-27', from: '2026-04-01', to: '2027-03-31' }]);
    expect(fiscalYearColumns(d('2025-11-16'), d('2026-11-16'), 4, 5)).toEqual([
      { label: 'FY 2025-26 (2025-11-16 to 2026-03-31)', from: '2025-11-16', to: '2026-03-31' },
      { label: 'FY 2026-27 (2026-04-01 to 2026-11-16)', from: '2026-04-01', to: '2026-11-16' },
    ]);
    expect(fiscalYearColumns(d('2026-01-01'), d('2026-12-31'), 1, 5)).toEqual([{ label: 'FY 2026', from: '2026-01-01', to: '2026-12-31' }]);
    // It stops one past the limit, so the caller can refuse the range.
    expect(fiscalYearColumns(d('2019-04-01'), d('2026-03-31'), 4, 5)).toHaveLength(6);
  });

  it("adds up each dimension's income, direct and indirect expenses", () => {
    let line = emptyProfit();
    for (const m of [
      { accountId: 'sales', amount: -50000 },
      { accountId: 'interest', amount: -2000 },
      { accountId: 'cogs', amount: 30000 },
      { accountId: 'rent', amount: 12000 },
      // A balance sheet line changes nothing.
      { accountId: 'bank', amount: 99999 },
    ]) {
      line = addToProfit(line, classes, m);
    }
    expect(profitView(line)).toEqual({ income: '52000.00', directExpense: '30000.00', grossProfit: '22000.00', indirectExpense: '12000.00', netProfit: '10000.00', netMargin: '19.23' });
    const loss = addToProfit(emptyProfit(), classes, { accountId: 'rent', amount: 5000 });
    expect(profitView(loss)).toMatchObject({ netProfit: '-5000.00', netMargin: null });
    expect(profitView(sumProfit(line, loss)).netProfit).toBe('5000.00');
    expect([isEmptyProfit(emptyProfit()), isEmptyProfit(loss)]).toEqual([true, false]);
  });
});
