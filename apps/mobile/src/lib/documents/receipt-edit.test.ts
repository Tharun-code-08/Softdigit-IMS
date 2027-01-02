import { describe, expect, it } from 'vitest';
import { RECEIPT_SAME, receiptEdit, receiptEditProblems, receiptPatch, receiptStands, type PatchRules, type ReceiptEdit, type SavedReceiptLine } from '@/lib/documents/receipt-edit';
import { orderLaidOver, withOrderedUnits, withRestOfOrder, type OrderToReceive, type ReceiptLine } from '@/lib/receipt-form';

const product = { productCode: 'PEN', description: 'Blue pen', expiryTracking: 'OPTIONAL' as const, isSerialised: false };
/** As the server answers it: amounts are text, and a day is a moment. */
const saved = (more: Partial<SavedReceiptLine> = {}): SavedReceiptLine => ({
  id: 'i1', productId: 'pen', quantity: '24.0000', uom: 'PCS', purchaseRate: '8.3300', batchNumber: null, serialNumber: null, serialNumbers: [], expiryDate: null, storageLocationId: 'rack', entryUom: null, entryQuantity: null, entryRate: null, product, ...more,
});
const inBoxes = saved({ entryUom: 'BOX', entryQuantity: '2.0000', entryRate: '100.0000' });
const edit = (items: SavedReceiptLine[], hasSerials = true): ReceiptEdit => receiptEdit({ grDate: '2027-01-01T00:00:00.000Z', supplierRef: 'DC-7', remarks: null, items }, {}, { hasSerials });
const rules: PatchRules = { isForOrder: true, defaultLocationId: 'bin' };
const itemsOf = (lines: ReceiptLine[], more: Partial<PatchRules> = {}) => receiptPatch({ lines }, { ...rules, ...more }).items;

describe('a saved receipt in the form', () => {
  it('has the numbers as somebody would type them, and the pieces of what was entered in boxes', () => {
    const { lines, ...head } = edit([inBoxes]);
    expect(head).toEqual({ grDate: '2027-01-01', supplierRef: 'DC-7', remarks: '', own: {} });
    expect(lines[0]).toMatchObject({ lineId: 'i1', label: 'PEN — Blue pen', quantity: '24', uom: 'PCS', purchaseRate: '8.33', storageLocationId: 'rack', expiry: 'OPTIONAL' });
  });

  it('asks for serial numbers only while they are switched on', () => {
    const phone = saved({ product: { ...product, isSerialised: true }, serialNumbers: ['S1'] });
    expect([edit([phone]).lines[0].serialised, edit([phone], false).lines[0].serialised]).toEqual([true, false]);
  });
});

describe('what a change sends', () => {
  it('is only what was changed, and a text that was emptied goes empty', () => {
    expect(receiptPatch({}, rules)).toEqual({});
    expect(receiptPatch({ remarks: ' ', supplierRef: ' DC-8 ' }, rules)).toEqual({ remarks: '', supplierRef: 'DC-8' });
    expect(receiptPatch({ grDate: '2026-12-31' }, { ...rules, receiptType: 'FULL' })).toEqual({ grDate: '2026-12-31' });
  });

  it('gives a line in boxes back as it was entered, or its value would drift', () => {
    const { lines } = edit([inBoxes]);
    expect(itemsOf(lines)).toEqual([{ productId: 'pen', quantity: 2, uom: 'BOX', purchaseRate: 100, storageLocationId: 'rack' }]);
    expect(itemsOf([{ ...lines[0], quantity: '12' }])?.[0]).toMatchObject({ quantity: 1, uom: 'BOX', purchaseRate: 100 });
    expect(itemsOf([{ ...lines[0], quantity: '13' }])?.[0]).toMatchObject({ quantity: 13, uom: 'PCS', purchaseRate: 8.33 });
  });

  it('keeps the serial numbers, also those of the website and once they are switched off', () => {
    const { lines } = edit([saved({ quantity: 2, serialNumbers: ['S1', 'S2'], product: { ...product, isSerialised: true } }), saved({ id: 'i2', quantity: 1, serialNumber: 'OLD-1' })], false);
    expect(itemsOf(lines)).toMatchObject([{ serialNumbers: ['S1', 'S2'] }, { serialNumber: 'OLD-1' }]);
    expect(itemsOf(lines)?.[1]).not.toHaveProperty('serialNumbers');
  });

  it('says how much of the order the lines are, as the server would keep the old word', () => {
    const { lines } = edit([saved()]);
    expect(receiptPatch({ lines }, { ...rules, receiptType: 'PARTIAL' }).receiptType).toBe('PARTIAL');
    expect(receiptPatch({ lines }, rules)).not.toHaveProperty('receiptType');
  });
});

describe('the rest of the order below it', () => {
  const order: OrderToReceive = { id: 'po', shopId: 's', supplier: 'Sri', remarks: null, items: [{ productId: 'pen', orderQty: 24, rate: 8.33, lineDescription: null }, { productId: 'ink', orderQty: 5, rate: 40, lineDescription: 'Ink' }] };

  it('is no change, and is not sent', () => {
    const { lines } = edit([saved()]);
    const all = withRestOfOrder(lines, order);
    expect(all.map(({ productId, quantity }) => [productId, quantity])).toEqual([['pen', '24'], ['ink', '']]);
    expect(RECEIPT_SAME.lines?.(all, lines)).toBe(true);
    expect(itemsOf(all)).toHaveLength(1);
    expect(RECEIPT_SAME.lines?.([all[0], { ...all[1], quantity: '5' }], lines)).toBe(false);
  });
});

describe('a line of an order in boxes that was saved in pieces', () => {
  const order: OrderToReceive = { id: 'po', shopId: 's', supplier: 'Sri', remarks: null, items: [{ productId: 'pen', orderQty: 24, rate: 8.33, lineDescription: null, entryUom: 'BOX', entryQuantity: 2, entryRate: 100 }] };
  const onOrder = (item: SavedReceiptLine, more: Partial<ReceiptLine> = {}) => itemsOf(withOrderedUnits(edit([item]).lines, order).map((line) => ({ ...line, ...more })))?.[0];

  it('goes back as it was while nobody touches it, and in boxes once it has been counted on to whole ones', () => {
    expect(onOrder(saved({ quantity: 13 }))).toMatchObject({ quantity: 13, uom: 'PCS', purchaseRate: 8.33 });
    expect(onOrder(saved({ quantity: 13 }), { quantity: '24' })).toMatchObject({ quantity: 2, uom: 'BOX', purchaseRate: 100 });
    expect(onOrder(saved({ quantity: 12 }))).toMatchObject({ quantity: 12, uom: 'PCS' });
    expect(onOrder(saved({ quantity: 13, purchaseRate: 9 }), { quantity: '24' })).toMatchObject({ quantity: 24, uom: 'PCS', purchaseRate: 9 });
    expect(onOrder(inBoxes)).toMatchObject({ quantity: 2, uom: 'BOX' });
  });
});

describe('after a lost answer', () => {
  const stands = receiptStands(rules).lines!;
  const { lines } = edit([saved({ quantity: 2, purchaseRate: 8.5, batchNumber: 'B1' }), inBoxes]);

  it('is found again with new ids, in another order and another writing', () => {
    const now = edit([saved({ id: 'n1', quantity: '24.0000', entryUom: 'BOX', entryQuantity: '2.0000', entryRate: '100.0000' }), saved({ id: 'n2', quantity: '2.0000', purchaseRate: '8.5000', batchNumber: 'B1' })]).lines;
    const typed = [{ ...lines[0], quantity: '2.0', batchNumber: ' B1 ' }, lines[1], ...orderLaidOver({ id: 'po', shopId: 's', supplier: 'Sri', remarks: null, items: [{ productId: 'ink', orderQty: 5, rate: 40, lineDescription: 'Ink' }] }).lines];
    expect(stands(typed, now)).toBe(true);
    // Nobody chose a storage area: the first one was sent.
    expect(stands([{ ...typed[0], storageLocationId: '' }, lines[1]], edit([saved({ quantity: 2, purchaseRate: 8.5, batchNumber: 'B1', storageLocationId: 'bin' }), inBoxes]).lines)).toBe(true);
  });

  it('is still a change while only the batch of goods is typed: a draft holds it', () => {
    expect(stands([...lines, { ...lines[0], lineId: 'po-ink', productId: 'ink', quantity: '' }], lines)).toBe(false);
  });

  it('is not found while anything of it is missing', () => {
    for (const more of [{ quantity: '3' }, { purchaseRate: '8.51' }, { batchNumber: '' }, { expiryDate: '2030-01-01' }, { serials: ['S1'] }]) expect(stands([{ ...lines[0], ...more }, lines[1]], lines)).toBe(false);
  });
});

describe('what is wrong with a change', () => {
  const receipt = { shopId: 's', supplierName: 'Sri' };
  const more = { today: '2027-01-02', isForOrder: true, hasPlace: true };
  const late = edit([saved({ product: { ...product, isSerialised: true } })]);

  it('is looked for in the lines only once one is another', () => {
    expect(receiptEditProblems(receipt, { ...late, grDate: '2027-01-03' }, { ...more, isLineChanged: false })).toEqual({ grDate: 'The receipt date cannot be in the future' });
    expect(Object.keys(receiptEditProblems(receipt, late, { ...more, isLineChanged: true }))).toEqual(['lines.0.serialNumbers']);
    expect(receiptEditProblems(receipt, { ...late, lines: [{ ...late.lines[0], quantity: '' }] }, { ...more, isLineChanged: true })).toEqual({ lines: 'Scan or type what came' });
  });
});
