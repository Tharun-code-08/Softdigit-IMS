import { describe, expect, it } from 'vitest';
import { groupByApp } from './module-groups';

describe('groupByApp (apps plan S8)', () => {
  it('groups modules by app in launcher order, including Accounting', () => {
    const groups = groupByApp([
      { key: 'eway-bills', app: 'compliance' },
      { key: 'products', app: 'inventory' },
      { key: 'crm', app: 'crm' },
      { key: 'accounting', app: 'accounting' },
      { key: 'invoices', app: 'accounting' },
      { key: 'approvals', app: 'shared' },
    ]);
    expect(groups.map((g) => [g.title, g.modules.map((m) => m.key)])).toEqual([
      ['Inventory', ['products']],
      ['CRM', ['crm']],
      ['Accounting', ['accounting', 'invoices']],
      ['Compliance', ['eway-bills']],
      ['Across apps', ['approvals']],
    ]);
  });

  it('never hides a module without a known app', () => {
    expect(groupByApp([{ key: 'old' }, { key: 'odd', app: 'mystery' }])).toEqual([{ id: 'shared', title: 'Across apps', modules: [{ key: 'old' }, { key: 'odd', app: 'mystery' }] }]);
  });
});
