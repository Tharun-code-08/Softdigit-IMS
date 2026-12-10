import { Prisma } from '@prisma/client';
import { buildCashFlow } from './financial-statements.service';
import type { AccountTotals } from './gl-balances.service';
import { byAccountCode, cashFlowSections, type ChartAccount, periodColumns, statementSection } from './statement-builders';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const D = (n: number) => new Prisma.Decimal(n);

const acc = (id: string, parentId: string | null, rootType: string, extra: Partial<ChartAccount> = {}): ChartAccount => ({
  id,
  code: id,
  name: id,
  parentId,
  rootType,
  accountType: null,
  isGroup: false,
  templateKey: null,
  ...extra,
});

/** A small chart in the shape of the India template. */
const chart: ChartAccount[] = [
  acc('1000', null, 'ASSET', { isGroup: true, name: 'Assets' }),
  acc('1100', '1000', 'ASSET', { isGroup: true, name: 'Current Assets' }),
  acc('1110', '1100', 'ASSET', { isGroup: true, name: 'Accounts Receivable' }),
  acc('1111', '1110', 'ASSET', { name: 'Debtors', accountType: 'RECEIVABLE', templateKey: 'debtors' }),
  acc('1130', '1100', 'ASSET', { isGroup: true, name: 'Cash In Hand', accountType: 'CASH' }),
  acc('1131', '1130', 'ASSET', { name: 'Cash', accountType: 'CASH', templateKey: 'cash' }),
  acc('1160', '1100', 'ASSET', { isGroup: true, name: 'Stock Assets' }),
  acc('1161', '1160', 'ASSET', { name: 'Stock In Hand', accountType: 'STOCK', templateKey: 'stock_in_hand' }),
  acc('1200', '1000', 'ASSET', { isGroup: true, name: 'Fixed Assets' }),
  acc('1203', '1200', 'ASSET', { name: 'Furniture', accountType: 'FIXED_ASSET', templateKey: 'furniture_fixtures' }),
  acc('1208', '1200', 'ASSET', { name: 'Accumulated Depreciation', accountType: 'ACCUMULATED_DEPRECIATION', templateKey: 'accumulated_depreciation' }),
  acc('1299', '1200', 'ASSET', { name: 'Shop fit-out (added by the company)' }),
  acc('2000', null, 'LIABILITY', { isGroup: true, name: 'Liabilities' }),
  acc('2110', '2000', 'LIABILITY', { isGroup: true, name: 'Accounts Payable' }),
  acc('2111', '2110', 'LIABILITY', { name: 'Creditors', accountType: 'PAYABLE', templateKey: 'creditors' }),
  acc('2200', '2000', 'LIABILITY', { isGroup: true, name: 'Loans' }),
  acc('2201', '2200', 'LIABILITY', { name: 'Secured Loans', templateKey: 'secured_loans' }),
  acc('2299', '2200', 'LIABILITY', { name: 'Director loan (added)' }),
  acc('3000', null, 'EQUITY', { isGroup: true, name: 'Equity' }),
  acc('3002', '3000', 'EQUITY', { name: "Owner's Capital", accountType: 'EQUITY', templateKey: 'owners_capital' }),
  acc('4000', null, 'INCOME', { isGroup: true, name: 'Income' }),
  acc('4101', '4000', 'INCOME', { name: 'Sales', templateKey: 'sales' }),
  acc('5000', null, 'EXPENSE', { isGroup: true, name: 'Expenses' }),
  acc('5111', '5000', 'EXPENSE', { name: 'COGS', templateKey: 'cost_of_goods_sold' }),
  acc('5214', '5000', 'EXPENSE', { name: 'Depreciation', accountType: 'DEPRECIATION', templateKey: 'depreciation' }),
];

const totals = (balances: Record<string, number>) =>
  new Map<string, AccountTotals>(Object.entries(balances).map(([id, b]) => [id, b >= 0 ? { debit: D(b), credit: D(0) } : { debit: D(0), credit: D(-b) }]));

describe('periodColumns', () => {
  it('splits a fiscal year into quarters that start in April', () => {
    const cols = periodColumns(d('2026-04-01'), d('2026-11-14'), 'QUARTERLY', 4);
    expect(cols).toEqual([
      { label: 'Apr–Jun 2026', from: '2026-04-01', to: '2026-06-30' },
      { label: 'Jul–Sep 2026', from: '2026-07-01', to: '2026-09-30' },
      { label: 'Oct–Nov 2026', from: '2026-10-01', to: '2026-11-14' },
    ]);
  });

  it('gives months, a partial first month included, and one column for YEARLY', () => {
    expect(periodColumns(d('2026-01-15'), d('2026-03-31'), 'MONTHLY', 4).map((c) => [c.label, c.from, c.to])).toEqual([
      ['Jan 2026', '2026-01-15', '2026-01-31'],
      ['Feb 2026', '2026-02-01', '2026-02-28'],
      ['Mar 2026', '2026-03-01', '2026-03-31'],
    ]);
    expect(periodColumns(d('2026-04-01'), d('2027-03-31'), 'YEARLY', 4)).toEqual([{ label: '1 Apr 2026 – 31 Mar 2027', from: '2026-04-01', to: '2027-03-31' }]);
  });

  it('aligns half-years to the fiscal year across the calendar year end', () => {
    expect(periodColumns(d('2026-04-01'), d('2027-03-31'), 'HALF_YEARLY', 4).map((c) => [c.from, c.to])).toEqual([
      ['2026-04-01', '2026-09-30'],
      ['2026-10-01', '2027-03-31'],
    ]);
  });
});

describe('statementSection', () => {
  it('rolls accounts up into their groups and leaves out rows that are zero in every column', () => {
    const amounts: Record<string, number[]> = { '1111': [100, 150], '1131': [0, 0], '1161': [40, 0], '1203': [0, 0], '1208': [0, 0], '1299': [0, 0] };
    const section = statementSection(chart, 'ASSET', 2, (id, c) => D(amounts[id]?.[c] ?? 0));
    expect(section.rows.map((r) => [r.code, r.depth, r.amounts])).toEqual([
      ['1000', 0, ['140.00', '150.00']],
      ['1100', 1, ['140.00', '150.00']],
      ['1110', 2, ['100.00', '150.00']],
      ['1111', 3, ['100.00', '150.00']],
      ['1160', 2, ['40.00', '0.00']],
      ['1161', 3, ['40.00', '0.00']],
    ]);
    expect(section.total).toEqual(['140.00', '150.00']);
  });

  it('keeps accounts that cancel out inside a group, showing the group at zero', () => {
    const amounts: Record<string, number> = { '1161': 1000, '1111': -1000 };
    const section = statementSection(chart, 'ASSET', 1, (id) => D(amounts[id] ?? 0));
    expect(section.rows.map((r) => [r.code, r.amounts[0]])).toEqual([
      ['1000', '0.00'],
      ['1100', '0.00'],
      ['1110', '-1000.00'],
      ['1111', '-1000.00'],
      ['1160', '1000.00'],
      ['1161', '1000.00'],
    ]);
    expect(section.total).toEqual(['0.00']);
  });
});

describe('cashFlowSections', () => {
  it('classifies by type, root and template key; added accounts follow their neighbours', () => {
    const s = cashFlowSections(chart);
    expect(s.get('1131')).toBe('cash');
    expect(s.get('1111')).toBe('operating');
    expect(s.get('1208')).toBe('operating');
    expect(s.get('1203')).toBe('investing');
    expect(s.get('1299')).toBe('investing');
    expect(s.get('2201')).toBe('financing');
    expect(s.get('2299')).toBe('financing');
    expect(s.get('3002')).toBe('financing');
    expect(s.get('4101')).toBe('operating');
    expect(s.has('1000')).toBe(false);
  });
});

describe('byAccountCode', () => {
  it('puts codes in order, numbers as numbers', () => {
    const codes = ['1100', '999', '1000', '1099'].map((code) => ({ code }));
    expect(codes.sort(byAccountCode).map((a) => a.code)).toEqual(['999', '1000', '1099', '1100']);
  });
});

describe('buildCashFlow', () => {
  // Opening: owner put in 1000 cash.
  const opening = totals({ '1131': 1000, '3002': -1000 });
  // In the period: sold 500 on credit (cost 300), collected 200, bought stock 400 on credit and paid 100,
  // bought furniture 250 for cash, depreciated 25, borrowed 300.
  const closing = totals({
    '1131': 1000 + 200 - 100 - 250 + 300,
    '1111': 500 - 200,
    '1161': 400 - 300,
    '2111': -(400 - 100),
    '1203': 250,
    '1208': -25,
    '2201': -300,
    '3002': -1000,
    '4101': -500,
    '5111': 300,
    '5214': 25,
  });

  it('lists its lines in chart order, whatever order the accounts were read in', () => {
    // The database returns rows in no fixed order (and an updated row moves), so the same books were read two ways and listed two ways.
    const inChartOrder = buildCashFlow(chart, opening, closing, '2026-04-01', '2026-11-14');
    const reversed = [...chart].reverse();
    const rotated = [...chart.slice(11), ...chart.slice(0, 11)];
    expect(buildCashFlow(reversed, opening, closing, '2026-04-01', '2026-11-14')).toEqual(inChartOrder);
    expect(buildCashFlow(rotated, opening, closing, '2026-04-01', '2026-11-14')).toEqual(inChartOrder);
    expect(inChartOrder.sections.find((s) => s.key === 'operating')!.lines.map((l) => l.label)).toEqual([
      'Net profit',
      'Net change in Accounts Receivable',
      'Net change in Stock Assets',
      'Depreciation',
      'Net change in Accounts Payable',
    ]);
  });

  it('explains the change in cash from profit, working capital, investing and financing', () => {
    const cf = buildCashFlow(chart, opening, closing, '2026-04-01', '2026-11-14');
    const operating = cf.sections.find((s) => s.key === 'operating')!;
    expect(operating.lines).toEqual([
      { label: 'Net profit', amount: '175.00' },
      { label: 'Net change in Accounts Receivable', amount: '-300.00' },
      { label: 'Net change in Stock Assets', amount: '-100.00' },
      { label: 'Depreciation', amount: '25.00' },
      { label: 'Net change in Accounts Payable', amount: '300.00' },
    ]);
    expect(operating.total).toBe('100.00');
    expect(cf.sections.find((s) => s.key === 'investing')).toMatchObject({ total: '-250.00', lines: [{ label: 'Net change in Furniture', amount: '-250.00' }] });
    expect(cf.sections.find((s) => s.key === 'financing')).toMatchObject({ total: '300.00', lines: [{ label: 'Net change in Secured Loans', amount: '300.00' }] });
    expect(cf).toMatchObject({ openingCash: '1000.00', closingCash: '1150.00', netChange: '150.00', reconciles: true });
  });
});
