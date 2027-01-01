import { describe, expect, it } from 'vitest';
import { knownStock, normalizeProduct } from './product-record';
import { productStatuses, shopStock, shopStockText } from './product-stock';

const PEN = normalizeProduct({
  id: 'p1', productCode: 'PEN-1', description: 'Blue pen', isActive: true, stockByShop: { s1: 4, gone: 2, empty: 0 }, totalStock: 6,
  plants: [{ shopId: 's1', minStockLevel: 5, maxStockLevel: 50, reorderQty: null }, { shopId: 's2', minStockLevel: 0 }, { shopId: 'gone', minStockLevel: 3, isActive: false }],
});

describe('the stock of a product', () => {
  it('is said for each shop that keeps it, and for one that still has some', () => {
    const shops = shopStock(PEN);
    expect(shops.map(({ shopId, stock, isKept }) => [shopId, stock, isKept])).toEqual([['s1', 4, true], ['s2', 0, true], ['gone', 2, false]]);
    expect(shops.map(shopStockText)).toEqual(['Low-stock level 5 · maximum 50', '', '']);
  });

  it('is not taken for nothing while it is not known', () => {
    expect([knownStock(PEN, 's1'), knownStock(PEN, 's2'), knownStock(PEN)]).toEqual([4, 0, 6]);
    expect(knownStock({ ...PEN, stockByShop: undefined, totalStock: undefined, currentStock: undefined }, 's1')).toBeNull();
  });

  it('is low, out or there, and says when the product is switched off', () => {
    const labels = (product: typeof PEN, shopId?: string) => productStatuses(product, shopId).map(({ label }) => label);
    expect([labels(PEN, 's1'), labels(PEN, 's2'), labels({ ...PEN, isActive: false })]).toEqual([['Low stock'], ['Out of stock'], ['Switched off', 'Low stock']]);
    expect(labels({ ...PEN, isTemplate: true })).toEqual(['Comes in sizes or colours']);
    expect(labels({ ...PEN, stockByShop: undefined, totalStock: undefined })).toEqual([]);
  });
});
