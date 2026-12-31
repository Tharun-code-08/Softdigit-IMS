import { describe, expect, it } from 'vitest';
import { priceRequest, ratesOf, withRates } from './line-prices';
import { addProductLine, orderItems, type SaleLineDraft } from './sale-lines';

const lines: SaleLineDraft[] = addProductLine([], { id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'PCS', sellingPrice: 100 });
const context = { customerId: 'c1', shopId: 's1', date: '2027-01-02' };

describe('prices the server gives', () => {
  it('asks only for lines with no typed price', () => {
    expect(priceRequest(context, lines)).toEqual({ ...context, lines: [{ key: 'p1', productId: 'p1', quantity: 1 }] });
    expect(priceRequest(context, [{ ...lines[0], unitPrice: '90' }])).toBeNull();
    expect(priceRequest(context, [{ ...lines[0], quantity: '' }])).toBeNull();
    expect(priceRequest({ ...context, customerId: undefined }, lines)).toBeNull();
  });

  it('sends the server’s rate in place of the product’s usual price', () => {
    const rates = ratesOf({ date: '2027-01-02', lines: [{ key: 'p1', rate: 87.5 }, { key: 'x' }] });
    expect(rates).toEqual({ p1: 87.5 });
    expect(orderItems(withRates(lines, rates)).items?.[0].unitPrice).toBe(87.5);
    expect(orderItems(withRates([{ ...lines[0], unitPrice: '90' }], rates)).items?.[0].unitPrice).toBe(90);
  });
});
