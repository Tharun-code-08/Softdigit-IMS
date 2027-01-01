import { describe, expect, it } from 'vitest';
import { headBlockers, lineBlockers, linesToCheck, listWideEdits, removedLines, reviewShape, setEdit, shopLeftOut, typedNumber, type DraftLine, type DraftView } from './list-draft';

const line = (over: Partial<DraftLine> = {}): DraftLine => ({
  index: 1, name: 'Sugar 1kg', written: 'sugar', productId: 'p1', label: 'Sugar 1kg pkt', suggestions: [], isNew: false, unit: 'PCS', quantity: 25, rate: 42, sellingPrice: null, removed: false, doubts: [], ...over,
});
const view = (over: Partial<DraftView> = {}): DraftView => ({
  version: 1, action: 'purchase_order', readingNumber: 7, supplier: 'Sri Traders', customer: null, warehouse: 'Main', date: '2027-01-01', remarks: null, total: 1050, lines: [line()], blockers: [], ...over,
});

describe('what each kind of list asks for', () => {
  it('names the party and the figures of a line', () => {
    expect(reviewShape('purchase_order')).toMatchObject({ party: 'supplier', hasDate: true, mayAddNew: true, quantity: true, rate: true, sellingPrice: 'new-product' });
    expect(reviewShape('sales_order')).toMatchObject({ party: 'customer', mayAddNew: true, sellingPrice: 'never' });
    expect(reviewShape('stocktake')).toMatchObject({ party: null, hasDate: false, mayAddNew: false, quantity: true, rate: false });
    expect(reviewShape('price_change')).toMatchObject({ quantity: false, rate: false, sellingPrice: 'always' });
    expect(reviewShape('goods_receipt').expiry).toBe(true);
    expect(reviewShape('gi_return').condition).toBe(true);
    expect(reviewShape('add_products').openingStock).toBe(true);
  });

  it('offers the whole-list buttons only when they would change something', () => {
    const unknown = view({ lines: [line({ productId: null }), line({ index: 2, productId: null, isNew: true, sellingPrice: null })] });
    expect(listWideEdits(unknown, true)).toEqual({ addAll: true, samePrice: true });
    expect(listWideEdits(unknown, false).addAll).toBe(false);
    expect(listWideEdits(view(), true)).toEqual({ addAll: false, samePrice: false });
    expect(listWideEdits(view({ action: 'stocktake', lines: [line({ productId: null })] }), true).addAll).toBe(false);
  });
});

describe('the shop that a list goes to', () => {
  it('is said beside the summary of an older server, and not twice', () => {
    const bill = view({ action: 'supplier_bill', warehouse: 'Town' });
    expect(shopLeftOut(bill, '📝 *Supplier bill draft*\nSupplier: Sri Traders')).toBe('Town');
    expect(shopLeftOut(bill, '📝 *Supplier bill draft*\nWarehouse: Town\nSupplier: Sri Traders')).toBeNull();
    // What somebody wrote below is no line of the draft itself.
    expect(shopLeftOut(bill, 'Supplier: Sri Traders\nRemarks: see Warehouse: Main')).toBe('Town');
  });

  it('is left to the summary for every other kind, as it stands there', () => {
    expect(['purchase_order', 'stocktake', 'price_change'].map((action) => shopLeftOut(view({ action }), ''))).toEqual([null, null, null]);
    expect(shopLeftOut(view({ action: 'customer_return', warehouse: null }), '')).toBeNull();
  });
});

describe('blockers', () => {
  const blocked = view({
    lines: [line(), line({ index: 2, doubts: [{ fields: ['rate'], text: 'hard to read' }] }), line({ index: 3, removed: true })],
    blockers: [{ line: null, text: 'Who is the supplier?' }, { line: 1, text: 'Line 1 (Sugar (brown): fine): the rate is missing' }],
  });

  it('puts each one by its line, without the prefix', () => {
    expect(headBlockers(blocked)).toEqual(['Who is the supplier?']);
    expect(lineBlockers(blocked, line({ name: 'Sugar (brown): fine' }))).toEqual(['the rate is missing']);
  });

  it('counts the lines that need a look', () => {
    expect(linesToCheck(blocked)).toBe(2);
    expect(removedLines(blocked)).toEqual(new Set([3]));
  });
});

describe('a typed box', () => {
  it('reads a number with commas, and refuses anything else', () => {
    expect(typedNumber('1,250.50')).toBe(1250.5);
    expect(typedNumber('₹ 40')).toBe(40);
    for (const text of ['', '-1', '1e3', 'abc', '.']) expect(typedNumber(text)).toBeNull();
  });

  it('makes a change only when the value is new', () => {
    expect(setEdit(line(), 'quantity', '30')).toEqual({ op: 'set', line: 1, field: 'quantity', value: 30 });
    expect(setEdit(line(), 'quantity', '25')).toBeNull();
    expect(setEdit(line(), 'quantity', 'many')).toBeNull();
    expect(setEdit(line(), 'unit', ' BOX ')).toEqual({ op: 'set', line: 1, field: 'unit', value: 'BOX' });
    expect(setEdit(line(), 'unit', 'PCS')).toBeNull();
    expect(setEdit(line(), 'name', '')).toBeNull();
    // The goods issue number is optional: clearing it takes it off.
    expect(setEdit(line({ giRef: 'GI-00002' }), 'giRef', ' ')).toEqual({ op: 'set', line: 1, field: 'giRef', value: '' });
    expect(setEdit(line(), 'giRef', '')).toBeNull();
    expect(setEdit(line({ unitAsk: { ask: 'pack', written: 'case', unit: 'PCS' } }), 'pack', '12')).toEqual({ op: 'set', line: 1, field: 'pack', value: 12 });
  });
});
