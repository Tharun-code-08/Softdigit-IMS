import { describe, expect, it } from 'vitest';
import { emptyProduct, productBody, suggestCode } from './product-form';

const form = { ...emptyProduct, name: 'Blue gel pen 0.5', category: 'Stationery', sellingPrice: '20', purchasePrice: '12.5', openingStock: '50', minStock: '10', hsnCode: '9608', expiryDate: '2030-12-31' };

describe('product form', () => {
  it('suggests a code from the name', () => {
    expect(suggestCode('Blue gel pen 0.5')).toBe('BLUE-GEL-PEN-05');
    expect(suggestCode('  A4 paper (500 sheets) ')).toBe('A4-PAPER-500-SHEETS');
  });

  it('sends the product with its shop, opening stock and low-stock level', () => {
    expect(productBody(form, 's1')).toEqual({
      body: { productCode: 'BLUE-GEL-PEN-05', description: 'Blue gel pen 0.5', uom: 'pcs', category: 'Stationery', sellingPrice: 20, purchasePrice: 12.5, hsnCode: '9608', plants: [{ shopId: 's1', openingStock: 50, minStockLevel: 10, batchNumber: 'OPENING', expiryDate: '2030-12-31' }] },
      problem: null,
    });
    expect(productBody({ ...form, code: 'pen-1', purchasePrice: '', minStock: '', hsnCode: '' }, 's1').body).toMatchObject({ productCode: 'PEN-1', purchasePrice: 0, plants: [{ shopId: 's1', openingStock: 50 }] });
  });

  it('sends a GST rate only when one is picked, from any the server accepts', () => {
    expect(productBody(form, 's1').body).not.toHaveProperty('gstRate');
    expect(productBody({ ...form, gstRate: '0.25' }, 's1').body).toMatchObject({ gstRate: 0.25 });
    expect(productBody({ ...form, gstRate: '40' }, 's1', ['40']).body).toMatchObject({ gstRate: 40 });
    expect(productBody({ ...form, gstRate: '40' }, 's1', ['5']).problem).toMatch(/GST/);
  });

  it('names what to fix', () => {
    expect(productBody({ ...form, name: 'x' }, 's1').problem).toMatch(/name/);
    expect(productBody({ ...form, code: 'bad code!' }, 's1').problem).toMatch(/letters, digits/);
    expect(productBody({ ...form, category: '' }, 's1').problem).toMatch(/category/);
    expect(productBody({ ...form, sellingPrice: '' }, 's1').problem).toMatch(/selling price/);
    expect(productBody({ ...form, sellingPrice: '1.234' }, 's1').problem).toMatch(/2 decimals/);
    expect(productBody({ ...form, hsnCode: '123' }, 's1').problem).toMatch(/HSN/);
    expect(productBody({ ...form, gstRate: '7' }, 's1').problem).toMatch(/GST/);
    expect(productBody(form, '').problem).toMatch(/shop/);
    expect(productBody({ ...form, expiryDate: '31/12/2030' }, 's1').problem).toMatch(/expiry date as YYYY-MM-DD/);
    // Batch and expiry are optional: goods that never expire leave them empty, and nothing empty is sent.
    expect(productBody({ ...form, expiryDate: '', batchNumber: ' ' }, 's1')).toMatchObject({ problem: null, body: { plants: [{ shopId: 's1', openingStock: 50, minStockLevel: 10 }] } });
    // No opening stock: no batch or expiry needed or sent.
    expect(productBody({ ...form, openingStock: '0', expiryDate: '' }, 's1').body?.plants[0]).toEqual({ shopId: 's1', openingStock: 0, minStockLevel: 10 });
  });
});
