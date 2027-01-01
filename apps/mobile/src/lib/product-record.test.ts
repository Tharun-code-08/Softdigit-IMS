import { describe, expect, it } from 'vitest';
import { gstText, normalizeOneProduct, normalizeProduct, stockStatus } from './product-record';

const SENT = {
  id: 'p1', productCode: 'PEN-1', description: 'Blue pen', uom: 'pcs', category: 'Stationery', purchasePrice: 12.5, sellingPrice: '20.00', mrp: null, gstRate: 12, isActive: false,
  plants: [{ id: 'pp1', shopId: 's1', minStockLevel: 5, maxStockLevel: null, reorderQty: 20, isActive: true, storageLocation: { code: 'A' } }, { shopId: 's2', minStockLevel: 0, isActive: false }],
  customFields: { grade: 'a' }, updatedAt: '2027-01-01T10:00:00.000Z',
};

describe('a product', () => {
  it('is read with its prices, its shops and when it was changed', () => {
    expect(normalizeProduct(SENT)).toMatchObject({
      sellingPrice: 20, mrp: null, isActive: false, updatedAt: '2027-01-01T10:00:00.000Z',
      plants: [{ shopId: 's1', minStockLevel: 5, maxStockLevel: null, reorderQty: 20, isActive: true }, { shopId: 's2', minStockLevel: 0, maxStockLevel: null, reorderQty: null, isActive: false }],
    });
  });

  it('carries the company’s own fields only when it was read by itself, also in a list of several', () => {
    expect([SENT, SENT].map(normalizeProduct).some((product) => 'customFields' in product)).toBe(false);
    expect(normalizeOneProduct(SENT).customFields).toEqual({ grade: 'a' });
    expect(normalizeOneProduct({ ...SENT, customFields: undefined }).customFields).toBeNull();
  });

  it('is low on stock at its minimum, in one shop or in all of them', () => {
    const product = { ...normalizeProduct(SENT), stockByShop: { s1: 5, s2: 9 }, totalStock: 14 };
    expect([stockStatus(product, 's1'), stockStatus(product, 's2'), stockStatus(product), stockStatus(product, 's3')]).toEqual(['low', 'in', 'in', 'out']);
  });

  it('says when its HSN code sets another GST rate', () => {
    const product = normalizeProduct(SENT);
    expect(gstText(product)).toBe('12%');
    expect(gstText({ ...product, effectiveGstRate: 5 })).toBe('5% (from the HSN code; the product says 12%)');
    expect(gstText({ ...product, taxPreference: 'NON_TAXABLE' })).toBe('Not taxable');
  });
});
