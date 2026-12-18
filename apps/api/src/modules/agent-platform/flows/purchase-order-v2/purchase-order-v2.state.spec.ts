import { MAX_ITEM_SCREENS } from '../item-chain';
import { itemsSummary, inr, MAX_LINES, readItemsStep, readNumber, readOrderStep, reviewText, type FlowLine } from './purchase-order-v2.state';

const offered = { suppliers: ['sup-1', 'sup-2'], warehouses: ['w-1'], products: ['p-1', 'p-2'] };
const today = '2026-12-18';
const order = { supplier: 'sup-1', warehouse: 'w-1', po_date: '2026-12-18', payment_terms: 'Net 30', remarks: '' };
const line = (over: Partial<FlowLine> = {}): FlowLine => ({ productId: 'p-1', label: 'RICE25', uom: 'BAG', quantity: 50, rate: 1250, taxPercent: 5, ...over });

describe('reading numbers typed on a phone', () => {
  it('takes plain numbers, with a thousands comma, and refuses everything else', () => {
    expect(readNumber('12')).toBe(12);
    expect(readNumber(' 1,250.5 ')).toBe(1250.5);
    for (const bad of ['', 'abc', '-3', '1e3', '1.2345', '12 kg', undefined, 5, null]) expect(readNumber(bad as never)).toBeNull();
    expect(readNumber('10.256', 2)).toBeNull();
  });
});

describe('the order step', () => {
  it('takes a listed supplier, a warehouse, a date, terms and remarks', () => {
    expect(readOrderStep({ ...order, remarks: ' urgent ' }, offered, today)).toEqual({
      ok: true,
      value: { supplier: { kind: 'listed', id: 'sup-1' }, warehouseId: 'w-1', poDate: '2026-12-18', paymentTerms: 'Net 30', remarks: 'urgent' },
    });
  });

  it('takes a supplier who is not in the list when a name is typed', () => {
    expect(readOrderStep({ ...order, supplier: '__other__', supplier_name: ' Ravi Traders ' }, offered, today)).toMatchObject({ ok: true, value: { supplier: { kind: 'typed', name: 'Ravi Traders' } } });
    expect(readOrderStep({ ...order, supplier: '__other__', supplier_name: '' }, offered, today)).toMatchObject({ ok: false });
  });

  it('refuses anything that was not offered, however it was sent', () => {
    expect(readOrderStep({ ...order, supplier: 'sup-9' }, offered, today)).toMatchObject({ ok: false, problem: 'Choose the supplier from the list.' });
    expect(readOrderStep({ ...order, warehouse: 'w-9' }, offered, today)).toMatchObject({ ok: false, problem: 'Choose the warehouse from the list.' });
    expect(readOrderStep({ ...order, payment_terms: 'Net 999' }, offered, today)).toMatchObject({ ok: false });
    expect(readOrderStep({ ...order, po_date: 'tomorrow' }, offered, today)).toMatchObject({ ok: false });
    expect(readOrderStep({ ...order, po_date: '2026-12-19' }, offered, today)).toMatchObject({ ok: false, problem: 'The PO date cannot be in the future.' });
    expect(readOrderStep({ ...order, remarks: 'x'.repeat(121) }, offered, today)).toMatchObject({ ok: false });
    expect(readOrderStep({}, offered, today)).toMatchObject({ ok: false });
  });
});

describe('the items step', () => {
  const add = { product: 'p-1', quantity: '50', rate: '', search: '', next: 'add' };

  it('adds an item at the product’s usual price when no rate is typed', () => {
    expect(readItemsStep(add, offered.products)).toEqual({ ok: true, value: { action: 'add', item: { productId: 'p-1', term: '', quantity: 50, rate: null } } });
    expect(readItemsStep({ ...add, rate: '1,250.50' }, offered.products)).toMatchObject({ value: { item: { rate: 1250.5 } } });
  });

  it('goes to review with nothing typed, and adds a typed item first when there is one', () => {
    expect(readItemsStep({ next: 'review' }, offered.products)).toEqual({ ok: true, value: { action: 'review', item: null } });
    expect(readItemsStep({ ...add, next: 'review' }, offered.products)).toMatchObject({ ok: true, value: { action: 'review', item: { productId: 'p-1' } } });
  });

  it('takes a typed code or name over the list, and does not need the product to have been offered', () => {
    expect(readItemsStep({ ...add, product: 'p-evil', search: ' rice ' }, offered.products)).toEqual({ ok: true, value: { action: 'add', item: { productId: '', term: 'rice', quantity: 50, rate: null } } });
    expect(readItemsStep({ ...add, product: '', search: '  ' }, offered.products)).toMatchObject({ ok: false });
    expect(readItemsStep({ next: 'search', search: 'rice' }, offered.products)).toEqual({ ok: false, problem: 'Choose what to do next.' });
  });

  it('refuses a product that was not offered, and a bad quantity or rate, with the reason', () => {
    expect(readItemsStep({ ...add, product: 'p-9' }, offered.products)).toMatchObject({ ok: false, problem: expect.stringContaining('not in the list') });
    expect(readItemsStep({ ...add, product: '' }, offered.products)).toMatchObject({ ok: false, problem: 'Choose the product, or type its code or name.' });
    expect(readItemsStep({ ...add, quantity: '0' }, offered.products)).toMatchObject({ ok: false });
    expect(readItemsStep({ ...add, quantity: '' }, offered.products)).toMatchObject({ ok: false });
    expect(readItemsStep({ ...add, quantity: '9999999999' }, offered.products)).toMatchObject({ ok: false });
    expect(readItemsStep({ ...add, rate: '-5' }, offered.products)).toMatchObject({ ok: false });
    expect(readItemsStep({ ...add, rate: '0' }, offered.products)).toMatchObject({ ok: false });
    expect(readItemsStep({ ...add, next: 'delete everything' }, offered.products)).toMatchObject({ ok: false, problem: 'Choose what to do next.' });
  });
});

describe('what the screens say', () => {
  it('groups rupees the Indian way', () => {
    expect(inr(131250)).toBe('₹1,31,250');
    expect(inr(1250.5)).toBe('₹1,250.5');
    expect(inr(0)).toBe('₹0');
  });

  it('lists the lines so far, and the latest ones with a count when there are many', () => {
    expect(itemsSummary([])).toBe('No items yet.');
    expect(itemsSummary([line()], 'Added.')).toBe('Added.\n\nOn the order (1 item):\n1. RICE25 · 50 BAG × ₹1,250 = ₹62,500');
    const many = Array.from({ length: 30 }, (_, i) => line({ label: `P${i + 1}` }));
    const text = itemsSummary(many);
    expect(text).toContain('(30 items)');
    expect(text).toContain('… 5 earlier');
    expect(text).toContain('30. P30');
    expect(text).not.toContain('P1 ');
    expect(text.length).toBeLessThan(4096);
  });

  it('shows the review with the server’s totals, MRP or not', () => {
    const args = { order: { supplier: { kind: 'listed' as const, id: 'sup-1' }, warehouseId: 'w-1', poDate: '2026-12-18', paymentTerms: 'Net 30', remarks: '' }, supplierName: 'Anand Foods', warehouseName: 'Main', lines: [line({ quantity: 10, rate: 80, taxPercent: 5 })] };
    const exclusive = reviewText({ ...args, pricesIncludeTax: false });
    expect(exclusive).toContain('Supplier: Anand Foods');
    expect(exclusive).toContain('Subtotal (excl. GST): ₹800');
    expect(exclusive).toContain('GST: ₹40');
    expect(exclusive).toContain('Total: ₹840');
    expect(exclusive).not.toContain('Remarks:');
    const mrp = reviewText({ ...args, order: { ...args.order, remarks: 'Urgent' }, lines: [line({ quantity: 1, rate: 118, taxPercent: 18 })], pricesIncludeTax: true });
    expect(mrp).toContain('Remarks: Urgent');
    expect(mrp).toContain('Subtotal (excl. GST): ₹100');
    expect(mrp).toContain('Total: ₹118');
  });

  it('caps an order at as many lines as the form has item screens', () => {
    expect(MAX_LINES).toBe(MAX_ITEM_SCREENS);
  });
});
