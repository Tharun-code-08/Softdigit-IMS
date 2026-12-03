import { Prisma } from '@prisma/client';
import type { ChartAccount } from '../reports/statement-builders';
import { addTotals, buildGroupChart, companyList, subtractTotals, toGroupTotals } from './consolidation-rules';

const d = (n: number) => new Prisma.Decimal(n);
const acct = (id: string, code: string, name: string, rootType: string, extra: Partial<ChartAccount> = {}): ChartAccount => ({
  id,
  code,
  name,
  parentId: null,
  rootType,
  accountType: null,
  isGroup: false,
  templateKey: null,
  ...extra,
});

describe('buildGroupChart', () => {
  const parent = {
    companyId: 'P',
    code: 'CO-P',
    name: 'Parent',
    accounts: [
      acct('p-exp', '5000', 'Expenses', 'EXPENSE', { isGroup: true, templateKey: 'expenses' }),
      acct('p-rent', '5202', 'Office Rent', 'EXPENSE', { parentId: 'p-exp', templateKey: 'office_rent' }),
      acct('p-cash', '1131', 'Cash', 'ASSET', { templateKey: 'cash' }),
      acct('p-misc', '4900', 'Misc income', 'INCOME'),
    ],
  };

  it('joins accounts by template key first, then by code, only when of the same kind', () => {
    const sub = {
      companyId: 'S',
      code: 'CO-S',
      name: 'Sub',
      accounts: [
        acct('s-exp', '5000', 'Expenses', 'EXPENSE', { isGroup: true, templateKey: 'expenses' }),
        // Renumbered, still the template's rent: joins by key.
        acct('s-rent', '5299', 'Rent', 'EXPENSE', { parentId: 's-exp', templateKey: 'office_rent' }),
        // Same code as the parent's, no key: joins by code.
        acct('s-misc', '4900', 'Other income', 'INCOME'),
        // Same code as Cash but a liability: does not join.
        acct('s-loan', '1131', 'Director loan', 'LIABILITY'),
        // Its own account, under the joined Expenses group.
        acct('s-fuel', '5301', 'Fuel', 'EXPENSE', { parentId: 's-exp' }),
      ],
    };
    const chart = buildGroupChart(parent, [sub]);
    const map = chart.accountMap.get('S')!;
    expect(map.get('s-exp')).toBe('p-exp');
    expect(map.get('s-rent')).toBe('p-rent');
    expect(map.get('s-misc')).toBe('p-misc');
    expect(map.get('s-loan')).toBe('S:s-loan');
    expect(map.get('s-fuel')).toBe('S:s-fuel');

    const fuel = chart.accounts.find((a) => a.id === 'S:s-fuel')!;
    expect(fuel).toMatchObject({ name: 'Fuel (CO-S)', parentId: 'p-exp', rootType: 'EXPENSE' });
    expect([...chart.unmatched.values()].map((u) => u.code).sort()).toEqual(['1131', '5301']);
    expect(chart.accounts).toHaveLength(parent.accounts.length + 2);
  });

  it('keeps a template-key match of another kind from winning over the code', () => {
    const sub = { companyId: 'S', code: 'CO-S', name: 'Sub', accounts: [acct('s-x', '5202', 'Rent', 'EXPENSE', { templateKey: 'cash' })] };
    expect(buildGroupChart(parent, [sub]).accountMap.get('S')!.get('s-x')).toBe('p-rent');
  });
});

describe('group totals', () => {
  it('maps, adds and subtracts account totals', () => {
    const map = new Map([
      ['a1', 'g1'],
      ['a2', 'g1'],
      ['a3', 'g2'],
    ]);
    const mapped = toGroupTotals(
      new Map([
        ['a1', { debit: d(10), credit: d(0) }],
        ['a2', { debit: d(5), credit: d(2) }],
        ['a3', { debit: d(0), credit: d(7) }],
        ['unknown', { debit: d(99), credit: d(0) }],
      ]),
      map,
    );
    expect(mapped.get('g1')).toEqual({ debit: d(15), credit: d(2) });
    expect(mapped.has('unknown')).toBe(false);

    const added = addTotals([mapped, new Map([['g2', { debit: d(1), credit: d(1) }]])]);
    expect(added.get('g2')).toEqual({ debit: d(1), credit: d(8) });
    const diff = subtractTotals(added, new Map([['g1', { debit: d(5), credit: d(0) }], ['g3', { debit: d(1), credit: d(0) }]]));
    expect(diff.get('g1')).toEqual({ debit: d(10), credit: d(2) });
    expect(diff.get('g3')).toEqual({ debit: d(-1), credit: d(0) });
  });

  it('names companies for messages', () => {
    expect(companyList([{ code: 'CO-B', name: 'Beta' }, { code: 'CO-C', name: 'Gamma' }])).toBe('CO-B Beta, CO-C Gamma');
  });
});
