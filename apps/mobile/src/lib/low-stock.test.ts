import { describe, expect, it } from 'vitest';
import { lowStockPage, lowStockStatus, lowStockText, toLowStockRow } from './low-stock';
import { readReport } from './report-page';

const rice = { product_id: 'p1', product_code: 'RICE-5', description: 'Basmati rice 5 kg', current_stock: '8', min_stock_level: '10', uom: 'BAG', shop_id: 's1', shop_name: 'Main shop' };

describe('a product that is low', () => {
  it('says how much is left, and its minimum', () => {
    const row = toLowStockRow(rice);
    expect(row).toEqual({ productId: 'p1', productCode: 'RICE-5', name: 'Basmati rice 5 kg', currentStock: 8, minStockLevel: 10, uom: 'BAG', shopId: 's1', shopName: 'Main shop', at: 0 });
    expect([lowStockText(row), lowStockStatus(row).label]).toEqual(['8 BAG, minimum 10', 'Low stock']);
  });

  it('is out of stock at nothing, and below it', () => {
    expect([0, -2, 0.5].map((currentStock) => lowStockStatus({ currentStock }).label)).toEqual(['Out of stock', 'Out of stock', 'Low stock']);
    expect(lowStockText({ currentStock: 0, minStockLevel: 25, uom: 'KG' })).toBe('0 KG, minimum 25');
  });

  it('is read from an older server too, which names neither the unit nor the shop', () => {
    const { uom: _uom, shop_id: _shop, shop_name: _name, ...older } = rice;
    const row = toLowStockRow(older);
    expect([lowStockText(row), row.shopId, row.shopName]).toEqual(['8, minimum 10', null, null]);
  });
});

describe('the list of them', () => {
  it('counts a product once for each shop, as Home does', () => {
    const answer = { success: true, data: { rows: [rice, { ...rice, shop_id: 's2' }], summary: { bands: {} }, pagination: { page: 1, limit: 25, totalCount: 7 } } };
    const { items, total } = readReport(() => null)(answer, toLowStockRow, null);
    expect([items.map(({ at }) => at), total]).toEqual([[0, 1], 7]);
  });

  it('opens with the shop of the figure or of the notice', () => {
    expect([lowStockPage('s1'), lowStockPage(''), lowStockPage()]).toEqual(['/low-stock?shop=s1', '/low-stock', '/low-stock']);
  });
});
