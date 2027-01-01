import { describe, expect, it } from 'vitest';
import { agingPartyRoute, bucketLabel, buildTree, combine, isBalanced, oldestBucket, reportUrl, toAging, toBalanceSheet, toProfitAndLoss, type StatementRow } from './report-rules';

const row = (code: string, depth: number, isGroup: boolean, amount: string | string[]): StatementRow => ({ accountId: code, code, name: code, depth, isGroup, amounts: Array.isArray(amount) ? amount : [amount] });
const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';

describe('Accounting reports on the phone', () => {
  it('rebuilds groups and accounts from the server’s ordered list, leaving out zeros', () => {
    const tree = buildTree([
      row('Indirect expenses', 0, true, '7000'),
      row('Rent', 1, false, '5000'),
      row('Office', 1, true, '2000'),
      row('Stationery', 2, false, '2000'),
      row('Printing', 2, false, '0'),
      row('Empty group', 0, true, '0'),
      row('Direct expenses', 0, true, '100'),
      row('Freight', 1, false, '100'),
    ]);
    expect(tree.map((n) => n.row.name)).toEqual(['Indirect expenses', 'Direct expenses']);
    expect(tree[0].children.map((n) => n.row.name)).toEqual(['Rent', 'Office']);
    expect(tree[0].children[1].children.map((n) => n.row.name)).toEqual(['Stationery']);
    expect(tree[0].amount).toBe('7000.00');
  });

  it('adds flows across two financial years and takes the last position', () => {
    expect(combine(['100.50', '200'], 'sum')).toBe('300.50');
    expect(combine(['100', '250'], 'last')).toBe('250');
    expect(combine([], 'sum')).toBe('0.00');
    expect(buildTree([row('Cash', 0, false, ['10', '40'])], 'last')[0].amount).toBe('40');
  });

  it('says when the balance sheet agrees', () => {
    expect(isBalanced({ difference: ['0.00'] })).toBe(true);
    expect(isBalanced({ difference: ['12.00', '0.00'] })).toBe(true);
    expect(isBalanced({ difference: ['0.00', '5.00'] })).toBe(false);
  });

  it('reads the server’s reports with safe defaults', () => {
    expect(toProfitAndLoss({ netProfit: ['10'] })).toMatchObject({ income: { rows: [], total: ['0.00'] }, netProfit: ['10'] });
    expect(toBalanceSheet(null).difference).toEqual(['0.00']);
    expect(toAging({ side: 'PAYABLE', rows: [] })).toMatchObject({ side: 'PAYABLE', columns: [], totals: { total: '0.00' } });
  });

  it('names age groups in days and opens the party from the ageing', () => {
    expect(bucketLabel('Not due')).toBe('Not due');
    expect(bucketLabel('1–30')).toBe('1–30 days');
    expect(bucketLabel('Over 120')).toBe('Over 120 days');
    expect(agingPartyRoute('RECEIVABLE', ID)).toBe(`/customers/${ID}`);
    expect(agingPartyRoute('PAYABLE', ID)).toBe(`/suppliers/${ID}`);
    expect(agingPartyRoute('PAYABLE', 'x y')).toBeNull();
  });

  it('finds the oldest money of one customer', () => {
    const columns = ['Not due', '1–30', '31–60', 'Over 60'];
    expect(oldestBucket(columns, ['10.00', '5.00', '20.00', '0.00'])).toBe('31–60');
    expect(oldestBucket(columns, ['10.00', '0.00', '0.00', '0.00'])).toBeNull();
    expect(oldestBucket([], [])).toBeNull();
  });

  it('asks for one column for the chosen range', () => {
    expect(reportUrl('profit-and-loss', { from: '2026-04-01', to: '2026-11-29' })).toBe('/accounting/reports/profit-and-loss?from=2026-04-01&to=2026-11-29&periodicity=YEARLY');
  });
});
