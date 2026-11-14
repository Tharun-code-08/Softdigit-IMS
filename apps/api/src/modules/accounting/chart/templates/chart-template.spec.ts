import { GlAccountType, GlRootType } from '@prisma/client';
import { flattenChartTemplate } from './chart-template';
import { INDIA_STANDARD_CHART } from './india-standard';

describe('chart templates', () => {
  const flat = flattenChartTemplate(INDIA_STANDARD_CHART);
  const byKey = new Map(flat.filter((a) => a.key).map((a) => [a.key!, a]));

  it('India standard: puts every parent before its children and keeps codes unique', () => {
    const seen = new Set<string>();
    for (const account of flat) {
      if (account.parentCode) expect(seen.has(account.parentCode)).toBe(true);
      seen.add(account.code);
    }
    expect(new Set(flat.map((a) => a.code)).size).toBe(flat.length);
    expect(flat.length).toBeGreaterThanOrEqual(95);
  });

  it('India standard: has the five root groups, and children share their root type', () => {
    const roots = flat.filter((a) => !a.parentCode);
    expect(roots.map((r) => r.rootType).sort()).toEqual(
      [GlRootType.ASSET, GlRootType.EQUITY, GlRootType.EXPENSE, GlRootType.INCOME, GlRootType.LIABILITY].sort(),
    );
    const byCode = new Map(flat.map((a) => [a.code, a]));
    for (const account of flat) {
      if (account.parentCode) expect(account.rootType).toBe(byCode.get(account.parentCode)!.rootType);
    }
  });

  it('India standard: keeps the GST, stock and control accounts later slices post to', () => {
    const expected: [string, GlAccountType, GlRootType][] = [
      ['debtors', GlAccountType.RECEIVABLE, GlRootType.ASSET],
      ['creditors', GlAccountType.PAYABLE, GlRootType.LIABILITY],
      ['cash', GlAccountType.CASH, GlRootType.ASSET],
      ['stock_in_hand', GlAccountType.STOCK, GlRootType.ASSET],
      ['stock_received_not_billed', GlAccountType.STOCK_RECEIVED_NOT_BILLED, GlRootType.LIABILITY],
      ['cost_of_goods_sold', GlAccountType.COST_OF_GOODS_SOLD, GlRootType.EXPENSE],
      ['stock_adjustment', GlAccountType.STOCK_ADJUSTMENT, GlRootType.EXPENSE],
      ['sales', GlAccountType.INCOME_ACCOUNT, GlRootType.INCOME],
      ['output_cgst', GlAccountType.TAX, GlRootType.LIABILITY],
      ['output_sgst', GlAccountType.TAX, GlRootType.LIABILITY],
      ['output_igst', GlAccountType.TAX, GlRootType.LIABILITY],
      ['input_cgst', GlAccountType.TAX, GlRootType.ASSET],
      ['input_sgst', GlAccountType.TAX, GlRootType.ASSET],
      ['input_igst', GlAccountType.TAX, GlRootType.ASSET],
      ['tds_payable', GlAccountType.TAX, GlRootType.LIABILITY],
      ['round_off', GlAccountType.ROUND_OFF, GlRootType.EXPENSE],
      ['temporary_opening', GlAccountType.TEMPORARY, GlRootType.ASSET],
      ['retained_earnings', GlAccountType.EQUITY, GlRootType.EQUITY],
      ['depreciation', GlAccountType.DEPRECIATION, GlRootType.EXPENSE],
      ['accumulated_depreciation', GlAccountType.ACCUMULATED_DEPRECIATION, GlRootType.ASSET],
    ];
    for (const [key, type, rootType] of expected) {
      const account = byKey.get(key);
      expect({ key, type: account?.type, rootType: account?.rootType, isGroup: account?.isGroup }).toEqual({ key, type, rootType, isGroup: false });
    }
    // Advance, deferred, unrealized-FX and discount accounts exist (an audit finding).
    for (const key of ['customer_advances', 'supplier_advances', 'deferred_revenue', 'deferred_expense', 'unrealized_exchange_gain_loss', 'discount_allowed']) {
      expect(byKey.has(key)).toBe(true);
    }
  });

  it('rejects malformed templates', () => {
    const base = { key: 'T', label: 'T' };
    expect(() => flattenChartTemplate({ ...base, roots: [{ code: '1', name: 'A', group: true }] })).toThrow(/no root type/);
    expect(() => flattenChartTemplate({ ...base, roots: [{ code: '1', name: 'A', rootType: GlRootType.ASSET }] })).toThrow(/must be a group/);
    expect(() =>
      flattenChartTemplate({ ...base, roots: [{ code: '1', name: 'A', rootType: GlRootType.ASSET, group: true, children: [{ code: '1', name: 'B' }] }] }),
    ).toThrow(/duplicate code/);
    expect(() =>
      flattenChartTemplate({
        ...base,
        roots: [{ code: '1', name: 'A', rootType: GlRootType.ASSET, group: true, children: [{ code: '2', name: 'B', children: [{ code: '3', name: 'C' }] }] }],
      }),
    ).toThrow(/not a group/);
  });
});
