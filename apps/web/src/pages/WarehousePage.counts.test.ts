import { describe, expect, it } from 'vitest';
import { stockOverviewCounts } from './WarehousePage';

const row = (productId: string, shopId: string, currentStock: number, minStock = 0, active = true) => ({
  productId,
  shopId,
  currentStock,
  minStock,
  active,
});

describe('stockOverviewCounts', () => {
  it('counts each product once, however many plants hold it', () => {
    const counts = stockOverviewCounts([
      row('bolt', 'blr', 5),
      row('bolt', 'chn', 7),
      row('nut', 'blr', 0),
      row('nut', 'chn', 3),
      row('washer', 'blr', 0),
    ]);
    expect(counts).toMatchObject({ totalProducts: 3, productsInStock: 2, productsAtZero: 1, totalUnits: 15 });
  });

  it('counts low stock per product and plant against that plant\'s own minimum', () => {
    const rows = [row('bolt', 'blr', 2, 4), row('bolt', 'chn', 40, 4), row('nut', 'blr', 0, 10), row('nut', 'chn', 9, 0)];
    expect(stockOverviewCounts(rows).lowStock).toBe(2);
    expect(stockOverviewCounts(rows.filter((r) => r.shopId === 'chn')).lowStock).toBe(0);
  });

  it('counts a product listed under two locations of one plant once, and skips switched-off plants', () => {
    const counts = stockOverviewCounts([row('bolt', 'blr', 6, 8), row('bolt', 'blr', 6, 8), row('nut', 'chn', 1, 5, false)]);
    expect(counts).toMatchObject({ totalProducts: 2, totalUnits: 7, lowStock: 1 });
  });
});
