import { describe, expect, it } from 'vitest';
import { periodRange, salesSummary, type ProductSaleRow } from './ProductSalesReport';

const row = (invoice: string, quantity: number, total: number): ProductSaleRow => ({
  invoice_number: invoice, invoice_date: '2026-11-10', customer: 'Acme', status: 'PAID', quantity, uom: 'pcs', unit_price: total / quantity, discount: 0, taxable_value: total / 1.18, tax: total - total / 1.18, line_total: total,
});

describe('product sales report helpers', () => {
  it('works out preset periods ending today; the financial year starts on 1 April', () => {
    const today = new Date(2026, 11, 4);
    expect(periodRange('last30', today)).toEqual({ from: '2026-11-05', to: '2026-12-04' });
    expect(periodRange('month', today)).toEqual({ from: '2026-12-01', to: '2026-12-04' });
    expect(periodRange('quarter', today)).toEqual({ from: '2026-10-01', to: '2026-12-04' });
    expect(periodRange('fy', today)).toEqual({ from: '2026-04-01', to: '2026-12-04' });
    expect(periodRange('fy', new Date(2027, 1, 10))).toEqual({ from: '2026-04-01', to: '2027-02-10' });
  });

  it('sums quantity and value, counts bills once and averages the price per unit', () => {
    expect(salesSummary([row('INV-1', 2, 1000), row('INV-1', 1, 500), row('INV-2', 1, 520)])).toEqual({ quantity: 4, value: 2020, bills: 2, average: 505 });
    expect(salesSummary([])).toEqual({ quantity: 0, value: 0, bills: 0, average: 0 });
  });
});
