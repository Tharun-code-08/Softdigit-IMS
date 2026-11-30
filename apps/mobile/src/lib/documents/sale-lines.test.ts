import { describe, expect, it } from 'vitest';
import { addProductLine, freeLine, saleItems, type SaleLineDraft } from './sale-lines';
import { newDocumentKey, saveOutcome } from './save-outcome';

const product = { id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'PCS' };

describe('sale lines', () => {
  it('sends a product line with only what was typed: the server prices and taxes the rest', () => {
    const lines = addProductLine([], product);
    expect(saleItems(lines)).toEqual({ items: [{ productId: 'p1', uom: 'PCS', quantity: 1 }], problem: null });
    const priced: SaleLineDraft[] = [{ ...lines[0], quantity: '2.5', unitPrice: '1,200.50', discount: '10' }];
    expect(saleItems(priced).items).toEqual([{ productId: 'p1', uom: 'PCS', quantity: 2.5, unitPrice: 1200.5, discountAmount: 10 }]);
  });

  it('adds one more of a product already on the document', () => {
    const twice = addProductLine(addProductLine([], product), product);
    expect(twice).toHaveLength(1);
    expect(twice[0].quantity).toBe('2');
  });

  it('needs a description, price and GST rate on a line without a product', () => {
    const line = freeLine('f1');
    expect(saleItems([line]).problem).toBe('Line 1: describe what it is for.');
    expect(saleItems([{ ...line, label: 'Installation' }]).problem).toMatch(/enter the price/);
    expect(saleItems([{ ...line, label: 'Installation', unitPrice: '500', gstRate: '' }]).problem).toMatch(/choose the GST rate/);
    expect(saleItems([{ ...line, label: 'Installation', unitPrice: '500' }]).items).toEqual([{ description: 'Installation', quantity: 1, unitPrice: 500, gstRate: 18 }]);
  });

  it('names the line to fix', () => {
    const lines = addProductLine([], product);
    expect(saleItems([]).problem).toBe('Add at least one line.');
    expect(saleItems([{ ...lines[0], quantity: '0' }]).problem).toBe('Line 1 (SKU-1 — Widget): enter a quantity greater than 0.');
    expect(saleItems([{ ...lines[0], quantity: '1.2345' }]).problem).toMatch(/at most 3 decimals/);
    expect(saleItems([{ ...lines[0], unitPrice: '12a' }]).problem).toMatch(/price as a number/);
    expect(saleItems([{ ...lines[0], discount: '-5' }]).problem).toMatch(/discount as a number/);
  });
});

describe('save outcome', () => {
  it('treats an answer of no as refused, and no answer or a server failure as unknown', () => {
    expect(saveOutcome({ response: { status: 400 } })).toBe('refused');
    expect(saveOutcome({ response: { status: 409 } })).toBe('refused');
    expect(saveOutcome({ response: { status: 503 } })).toBe('unknown');
    expect(saveOutcome({ code: 'ERR_NETWORK' })).toBe('unknown');
    expect(saveOutcome(null)).toBe('unknown');
  });

  it('makes distinct keys', () => {
    expect(newDocumentKey('inv', () => 0.5, () => 1)).toBe('m-inv-1-i0000000i0000000');
    expect(newDocumentKey('inv')).not.toBe(newDocumentKey('inv'));
  });
});
