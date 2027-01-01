import { describe, expect, it } from 'vitest';
import { addProductLine, freeLine, lineFromInvoice, lineProblems, orderItems, purchaseItems, saleItems, type SaleLineDraft } from './sale-lines';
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
    for (const quantity of ['2.01', '16.1', '1.005', '64.1']) expect(saleItems([{ ...lines[0], quantity }]).items?.[0].quantity).toBe(Number(quantity));
    expect(saleItems([{ ...lines[0], unitPrice: '12a' }]).problem).toMatch(/price as a number/);
    expect(saleItems([{ ...lines[0], discount: '-5' }]).problem).toMatch(/discount as a number/);
  });
});

describe('the marks of the lines', () => {
  const [line] = addProductLine([], product);

  it('name everything that is wrong at once, each at its line', () => {
    expect(lineProblems([line, { ...line, key: 'b', quantity: '0', unitPrice: '12a', discount: 'x' }, { ...freeLine('f'), gstRate: '' }])).toEqual({
      'lines.1.quantity': 'Enter a quantity greater than 0',
      'lines.1.unitPrice': 'Enter the price as a number',
      'lines.1.discountAmount': 'Enter the discount as a number',
      'lines.2.description': 'Say what it is for',
      'lines.2.unitPrice': 'Enter the price',
      'lines.2.gstRate': 'Choose the GST rate',
    });
    expect(lineProblems([line], { needsPrice: true })).toEqual({ 'lines.0.unitPrice': 'Enter the price' });
    expect(lineProblems([{ ...line, defaultPrice: '20' }], { needsPrice: true })).toEqual({});
  });

  it('are there exactly when the lines cannot be sent', () => {
    const tries: SaleLineDraft[] = [line, { ...line, quantity: '1.2345' }, { ...line, quantity: '' }, { ...line, unitPrice: '1,200.50' }, { ...line, unitPrice: '-1' }, freeLine('f'), { ...freeLine('f'), label: 'Freight', unitPrice: '10' }];
    for (const one of tries) expect([one, Object.keys(lineProblems([one])).length > 0]).toEqual([one, saleItems([one]).items === null]);
  });
});

describe('credit note lines from an invoice', () => {
  it('credits at the invoice line’s quantity, price and GST rate', () => {
    const product = lineFromInvoice({ lineNo: 1, productId: 'p1', description: 'Widget', quantity: '2.000', uom: 'PCS', unitPrice: '150.00', gstRate: '12.00' });
    expect(product).toMatchObject({ key: 'inv-1', fromInvoice: true, label: 'Widget' });
    expect(saleItems([product]).items).toEqual([{ productId: 'p1', uom: 'PCS', quantity: 2, unitPrice: 150, gstRate: 12 }]);
    const service = lineFromInvoice({ lineNo: 2, productId: null, description: 'Installation', quantity: 1, uom: 'NOS', unitPrice: 500, gstRate: 18 });
    expect(saleItems([service]).items).toEqual([{ description: 'Installation', quantity: 1, unitPrice: 500, gstRate: 18 }]);
  });
});

describe('order lines', () => {
  it('sends a price on every line: typed, else the product’s usual one, and never a GST rate', () => {
    const lines = addProductLine([], { ...product, sellingPrice: 19.99 });
    expect(orderItems(lines)).toEqual({ items: [{ productId: 'p1', quantity: 1, unitPrice: 19.99, uom: 'PCS' }], problem: null });
    expect(orderItems([{ ...lines[0], unitPrice: '25', discount: '5' }]).items).toEqual([{ productId: 'p1', quantity: 1, unitPrice: 25, uom: 'PCS', discountAmount: 5 }]);
    expect(orderItems(addProductLine([], product)).problem).toBe('SKU-1 — Widget: enter the price.');
  });
});

describe('purchase order lines', () => {
  it('fills the purchase price, sends quantity and rate, and sums them before GST', () => {
    const lines = addProductLine([], { ...product, sellingPrice: 20, purchasePrice: 12.5 }, 'purchase');
    expect(lines[0].defaultPrice).toBe('12.5');
    expect(purchaseItems([{ ...lines[0], quantity: '4' }])).toEqual({ items: [{ productId: 'p1', orderQty: 4, rate: 12.5, uom: 'PCS' }], estimate: 50, problem: null });
    expect(purchaseItems([]).problem).toBe('Add at least one line.');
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
