import { describe, expect, it } from 'vitest';
import { section } from './apps/manifest';
import { ACCOUNTING_JOBS, INVENTORY_JOBS } from './home-jobs';

describe('Home’s job buttons', () => {
  it('start the main jobs, each found in the page list', () => {
    expect(INVENTORY_JOBS.map((j) => j.label)).toEqual(['New sale', 'Receive goods', 'Add product', 'Stock count', 'Issue goods', 'Move stock']);
    expect(ACCOUNTING_JOBS.map((j) => j.label)).toEqual(['Receive payment', 'New bill', 'Supplier bill']);
  });

  it('keep the till’s switch and keep money jobs out of Inventory', () => {
    expect(INVENTORY_JOBS[0].phoneSwitch).toBe('pos');
    expect(INVENTORY_JOBS.every((j) => !['payments', 'supplier-bills', 'accounting'].includes(j.module ?? ''))).toBe(true);
    expect(INVENTORY_JOBS.every((j) => !!j.permission)).toBe(true);
  });

  it('leave closing the day to Accounting, and the till where it was', () => {
    const idsOf = (...[app, id]: Parameters<typeof section>) => section(app, id)?.links.map((link) => link.id) ?? [];
    expect(idsOf('accounting', 'receivables')).toContain('store-closing');
    expect(idsOf('inventory', 'sales')).not.toContain('store-closing');
    expect(idsOf('inventory', 'sales')).toContain('pos');
  });
});
