import { MOST_RECORDS, recordsIn, rowsAre, savedRecords, type LookedUpRecord } from './answer-records';

const invoice = (id: string, number: string): LookedUpRecord => ({ kind: 'invoice', id, number });
const customer = (id: string, number: string): LookedUpRecord => ({ kind: 'customer', id, number });
const product = (id: string, number: string, code?: string): LookedUpRecord => ({ kind: 'product', id, number, ...(code ? { code } : {}) });

describe('recordsIn', () => {
  it('keeps what the answer names, once, in the order of the answer', () => {
    const looked = [customer('c1', 'Kumar Traders'), invoice('i1', 'INV-0042'), invoice('i2', 'INV-0043'), invoice('i1', 'INV-0042')];
    expect(recordsIn('**INV-0042** is late by 21 days. Kumar Traders still owes ₹18,400 on INV-0042.', looked)).toEqual([
      { kind: 'invoice', id: 'i1', number: 'INV-0042' },
      { kind: 'customer', id: 'c1', number: 'Kumar Traders' },
    ]);
    expect(recordsIn('Nothing is overdue.', looked)).toEqual([]);
    expect(recordsIn('INV-0042 is paid.', [])).toEqual([]);
  });

  it('does not take a number for a longer one that holds it', () => {
    const looked = [invoice('i4', 'INV-0004'), invoice('i42', 'INV-00042'), invoice('i7', 'INV-2026')];
    expect(recordsIn('INV-00042 is paid, INV-2026-00007 is not.', looked).map(({ id }) => id)).toEqual(['i42']);
    expect(recordsIn('XINV-00042', looked)).toEqual([]);
  });

  it('takes the longest name where one stands in another, and both where both are named', () => {
    const looked = [product('p1', 'Blue Pen'), product('p2', 'Blue Pen 0.7')];
    expect(recordsIn('Blue Pen 0.7: 12 left.', looked).map(({ id }) => id)).toEqual(['p2']);
    expect(recordsIn('Blue Pen: 40 left, Blue Pen 0.7: 12 left.', looked).map(({ id }) => id)).toEqual(['p1', 'p2']);
  });

  it('finds a product by its code, a name in any letters, and a number with another dash', () => {
    const looked = [product('p1', 'Camlin Eraser', 'ERS-01'), customer('c1', 'கோபி ஸ்டோர்ஸ்'), invoice('i1', 'INV-0042')];
    expect(recordsIn('ERS-01 is low. கோபி ஸ்டோர்ஸ் owes on inv\u20110042.', looked)).toEqual([
      { kind: 'product', id: 'p1', number: 'Camlin Eraser' },
      { kind: 'customer', id: 'c1', number: 'கோபி ஸ்டோர்ஸ்' },
      { kind: 'invoice', id: 'i1', number: 'INV-0042' },
    ]);
  });

  it('leaves out two records of one name, and a bare small number', () => {
    expect(recordsIn('INV-0042 is paid.', [invoice('main', 'INV-0042'), invoice('town', 'INV-0042')])).toEqual([]);
    expect(recordsIn('12 pens are left.', [invoice('i1', '12')])).toEqual([]);
  });

  it(`gives at most ${MOST_RECORDS}`, () => {
    const looked = Array.from({ length: 9 }, (_, i) => invoice(`i${i}`, `INV-010${i}`));
    const found = recordsIn(looked.map(({ number }) => number).join(', '), looked);
    expect(found.map(({ id }) => id)).toEqual(['i0', 'i1', 'i2', 'i3', 'i4']);
  });
});

describe('savedRecords', () => {
  it('reads back what was saved and nothing else', () => {
    const good = { kind: 'invoice', id: 'i1', number: 'INV-0042' };
    expect(savedRecords([{ ...good, note: 'x' }, { kind: 'invoice', id: null, number: 'INV-1' }, null, 'INV-2', { id: 'i3' }])).toEqual([good]);
    for (const value of [undefined, null, {}, 'INV-1']) expect(savedRecords(value)).toEqual([]);
  });
});

describe('rowsAre', () => {
  it('reads the record of each row, and of one row alone', () => {
    const read = rowsAre('product', 'description', 'productCode');
    const pen = { id: 'p1', description: 'Blue Pen', productCode: 'PEN-01', totalStock: 4 };
    expect(read([pen, { id: 'p2', productCode: 'X' }, null])).toEqual([{ kind: 'product', id: 'p1', number: 'Blue Pen', code: 'PEN-01' }]);
    expect(read(pen)).toEqual([{ kind: 'product', id: 'p1', number: 'Blue Pen', code: 'PEN-01' }]);
    expect(rowsAre('invoice', 'invoiceNumber')([{ id: 'i1', invoiceNumber: 'INV-1' }])).toEqual([{ kind: 'invoice', id: 'i1', number: 'INV-1' }]);
    expect(read(undefined)).toEqual([]);
  });
});
