import { describe, expect, it } from 'vitest';
import { priceRequest, ratesOf, refusedPrice, withRates } from './line-prices';
import { addProductLine, orderItems, type SaleLineDraft } from './sale-lines';

const lines: SaleLineDraft[] = addProductLine([], { id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'PCS', sellingPrice: 100 });
const context = { customerId: 'c1', shopId: 's1', date: '2027-01-02' };

describe('prices the server gives', () => {
  it('asks only for lines with no typed price', () => {
    expect(priceRequest(context, lines)).toEqual({ ...context, lines: [{ key: 'p1', productId: 'p1', quantity: 1 }] });
    expect(priceRequest(context, [{ ...lines[0], unitPrice: '90' }])).toBeNull();
    expect(priceRequest(context, [{ ...lines[0], quantity: '' }])).toBeNull();
    expect(priceRequest({ ...context, customerId: undefined }, lines)).toBeNull();
    for (const more of [{ isFree: true }, { isOtherUnit: true }]) expect(priceRequest(context, [{ ...lines[0], ...more }])).toBeNull();
  });

  it('sends the server’s rate in place of the product’s usual price', () => {
    const rates = ratesOf({ date: '2027-01-02', lines: [{ key: 'p1', rate: 87.5 }, { key: 'x' }] });
    expect(rates).toEqual({ p1: 87.5 });
    expect(orderItems(withRates(lines, rates)).items?.[0].unitPrice).toBe(87.5);
    expect(orderItems(withRates([{ ...lines[0], unitPrice: '90' }], rates)).items?.[0].unitPrice).toBe(90);
  });

  it('marks a price that this person may not change at its line', () => {
    const answer = (code: string, message: string) => ({ response: { status: 403, data: { error: { code, message } } } });
    const said = 'Line 2: the suggested price is 100.00, and your role may not change it';
    expect(refusedPrice(answer('PRICE_OVERRIDE_NOT_ALLOWED', said))).toEqual({ 'lines.1.unitPrice': 'The suggested price is 100.00, and your role may not change it' });
    expect([refusedPrice(answer('FORBIDDEN', said)), refusedPrice(answer('PRICE_OVERRIDE_NOT_ALLOWED', 'Not allowed')), refusedPrice(null)]).toEqual([{}, {}, {}]);
  });
});
