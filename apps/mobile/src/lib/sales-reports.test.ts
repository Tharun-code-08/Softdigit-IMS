import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGE_BANDS, AGE_IN_ADDRESS, AGES_ASKED, bandAsked, DAY_ROWS, readAgeing, readDayRows, readShopRows, toDayRow } from './sales-reports';

/** As the server sends it: each answer in the envelope of all answers, and amounts as text. */
const answer = (type: string, rows: unknown) => ({ success: true, data: { type, data: { rows } } });
const day = { shop_id: 's1', day: '2027-01-02T00:00:00.000Z', currency: 'INR', transactions: 37, gross_sales: '45000', tax: '2250.10', returns: '320.10', net_sales: '47929.90', average_bill: '1304.05', cash_received: '100.50', upi_received: '0', card_received: 0, other_received: '7' };

describe('the sales of each day', () => {
  it('come to what Home says, with what was returned beside it', () => {
    expect(toDayRow(day)).toEqual({ key: '2027-01-02|s1|INR', day: '2027-01-02', shopId: 's1', currency: 'INR', bills: 37, sales: 48250, returned: 320.1, tax: 2250.1, averageBill: 1304.05, cash: 100.5, upi: 0, card: 0, other: 7 });
  });

  it('stand apart for each shop and each currency', () => {
    const { items } = readDayRows(answer('daily-sales', [day, { ...day, currency: 'USD' }, { ...day, shop_id: 's2' }]), toDayRow, null);
    expect(new Set(items.map(({ key }) => key)).size).toBe(3);
  });

  it('go on for as long as a page is full, as the server does not say how many there are', () => {
    const page = (many: number) => answer('daily-sales', Array.from({ length: many }, () => day));
    expect([readDayRows(page(DAY_ROWS), toDayRow, null).next, readDayRows(page(DAY_ROWS), toDayRow, 2).next, readDayRows(page(DAY_ROWS - 1), toDayRow, 2).next]).toEqual([2, 3, null]);
    for (const nothing of [null, 'x', {}, { data: null }, answer('daily-sales', null)]) expect(readDayRows(nothing, toDayRow, null)).toEqual({ items: [], next: null, total: null });
  });
});

describe('the shops beside each other', () => {
  const row = { shop_id: 's1', shop_name: 'Main shop', currency: 'INR', transactions: 2, gross_sales: '300.50', net_sales: '280.50', tax: '10', returns: '20', average_bill: '150.25', purchasing: '90', purchase_orders: 1 };

  it('stand one level deeper in the answer than the days, beside the value of their stock', () => {
    const [first, ...others] = readShopRows(answer('store-comparison', { rows: [row], valuation: [{ shop_id: 's1', valuation: '5' }] }));
    expect(others).toEqual([]);
    expect(first).toEqual({ key: 's1|INR', shopId: 's1', shopName: 'Main shop', currency: 'INR', bills: 2, sales: 300.5, returned: 20, tax: 10, averageBill: 150.25, purchases: 90, orders: 1 });
  });

  it('name no currency for credit without a bill: the word of the server for it is none', () => {
    expect(readShopRows(answer('store-comparison', { rows: [{ ...row, currency: 'UNLINKED' }], valuation: [] }))[0].currency).toBeNull();
  });
});

describe('how long goods have been lying there', () => {
  const row = { productId: 'p1', productCode: 'RICE-5', description: 'Basmati rice', shopId: 's1', currentStock: 8, lastMovementAt: '2026-09-01T00:00:00.000Z', ageDays: 123, stockValue: 4000.5 };

  it('has the sums of all four ages, in their order, and the rows', () => {
    const { rows, bands } = readAgeing({ success: true, data: { buckets: [{ bucket: '90+', itemCount: 1, totalValue: 4000.5 }, { bucket: '0-30', itemCount: 4, totalValue: 10 }], rows: [row, { ...row, productId: undefined, lastMovementAt: null }] } });
    expect(bands.map(({ items, value }) => [items, value])).toEqual([[4, 10], [0, 0], [0, 0], [1, 4000.5]]);
    expect(rows[0]).toEqual({ key: '0', productId: 'p1', productCode: 'RICE-5', name: 'Basmati rice', shopId: 's1', currentStock: 8, days: 123, value: 4000.5, lastMovedAt: '2026-09-01T00:00:00.000Z' });
    // An older server does not say which product it is.
    expect([rows[1].productId, rows[1].lastMovedAt]).toEqual(['', null]);
  });

  it('asks for an age by the name of the server, and has one for an address that nothing in between changes', () => {
    const server = readFileSync(path.resolve(__dirname, '../../../api/src/modules/reports/reports.service.ts'), 'utf8');
    expect(/AGING_BUCKETS = \[([^\]]+)\]/.exec(server)?.[1]).toBe(AGE_BANDS.map((band) => `'${band}'`).join(', '));
    expect(AGES_ASKED.map(bandAsked)).toEqual([...AGE_BANDS]);
    expect([bandAsked('90+'), bandAsked(undefined), Object.values(AGE_IN_ADDRESS).every((name) => encodeURIComponent(name) === name)]).toEqual([undefined, undefined, true]);
  });
});
