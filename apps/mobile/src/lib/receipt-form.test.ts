import { describe, expect, it } from 'vitest';
import {
  addToReceipt,
  keepsEnteredLines,
  lineErrors,
  overReceived,
  receiptBody,
  receiptFormFromPayload,
  receiptProblem,
  splitLine,
  typeFromLines,
  withLineIds,
  type ReceiptForm,
  type ReceiptLine,
} from './receipt-form';

const line = (over: Partial<ReceiptLine> = {}): ReceiptLine => ({
  lineId: 'a',
  productId: 'p1',
  label: 'RICE1 — Basmati',
  quantity: '2',
  uom: 'KG',
  purchaseRate: '50',
  storageLocationId: '',
  expiryDate: '',
  batchNumber: '',
  ...over,
});
const form = (over: Partial<ReceiptForm> = {}): ReceiptForm => ({ shopId: 's1', grDate: '2027-01-01', receiptType: null, inwardShift: '', supplierName: 'Sri Traders', supplierRef: '', remarks: '', lines: [line()], ...over });
const scanned = { productId: 'p1', label: 'RICE1 — Basmati', uom: 'KG', purchaseRate: '50' };
const where = { order: false, storageLocationId: 'bin' };

describe('a scan on a receipt', () => {
  it('starts a line, then adds the pack’s pieces to it', () => {
    const first = addToReceipt([], scanned, 12, where);
    expect(first.kind).toBe('added');
    expect(first.lines[0]).toMatchObject({ quantity: '12', storageLocationId: 'bin', expiryDate: '' });
    const second = addToReceipt(first.lines, scanned, 12, where);
    expect([second.kind, second.lines[0]!.quantity]).toEqual(['incremented', '24']);
  });

  it('never goes past what an order still waits for, and says why', () => {
    const lines = [line({ quantity: '10', remainingQty: 12 })];
    expect(addToReceipt(lines, scanned, 12, { ...where, order: true })).toMatchObject({ kind: 'too-many', left: 2, lines });
    expect(addToReceipt([line({ quantity: '12', remainingQty: 12 })], scanned, 1, { ...where, order: true }).kind).toBe('full');
    expect(addToReceipt([], scanned, 1, { ...where, order: true }).kind).toBe('not-on-order');
  });

  it('counts two batches of one product together', () => {
    const two = splitLine([line({ quantity: '8', remainingQty: 10 })], 'a');
    expect(two).toHaveLength(2);
    expect(two[1]).toMatchObject({ quantity: '', batchNumber: '', productId: 'p1', remainingQty: 10 });
    const filled = [two[0]!, { ...two[1]!, quantity: '3' }];
    expect(overReceived(filled)).toMatchObject({ entered: 11, remaining: 10 });
    expect(typeFromLines([two[0]!, { ...two[1]!, quantity: '2' }], new Map([['p1', 10]]))).toBe('FULL');
    expect(typeFromLines([two[0]!], new Map([['p1', 10]]))).toBe('PARTIAL');
    // A product of the order with no line at all is not received in full.
    expect(typeFromLines([line({ quantity: '10' })], new Map([['p1', 10], ['p2', 1]]))).toBe('PARTIAL');
    expect(typeFromLines([line()], null)).toBe('FULL');
  });
});

describe('what must be fixed before saving', () => {
  it('asks for an expiry date only where it is required, and only to post', () => {
    const needed = form({ lines: [line({ expiry: 'MANDATORY' })] });
    expect(receiptProblem(needed, '2027-01-01', { post: false })).toBeNull();
    expect(receiptProblem(needed, '2027-01-01', { post: true })).toMatchObject({ lineId: 'a', field: 'expiryDate' });
    for (const expiry of ['OPTIONAL', 'NONE', undefined] as const) {
      expect(receiptProblem(form({ lines: [line({ expiry })] }), '2027-01-01', { post: true })).toBeNull();
    }
  });

  it('names the line and the field', () => {
    expect(receiptProblem(form({ supplierName: ' ' }), '2027-01-01', { post: false })?.message).toBe('Supplier name is required');
    expect(receiptProblem(form({ grDate: '2027-01-02' }), '2027-01-01', { post: false })?.message).toMatch(/future/);
    expect(receiptProblem(form({ lines: [line({ quantity: '0' })] }), '2027-01-01', { post: false })).toMatchObject({ field: 'quantity' });
    expect(receiptProblem(form({ lines: [line({ purchaseRate: 'x' })] }), '2027-01-01', { post: false })).toMatchObject({ field: 'purchaseRate' });
    expect(receiptProblem(form({ lines: [line({ serialised: true, serials: ['S1'] })] }), '2027-01-01', { post: false })).toMatchObject({ field: 'serials' });
    expect(receiptProblem(form({ lines: [line({ quantity: '3', remainingQty: 2 })] }), '2027-01-01', { post: false })?.message).toMatch(/only 2 still to come/);
  });
});

describe('the receipt sent to the server', () => {
  it('sends nothing empty, and no expiry date for goods that do not expire', () => {
    const body = receiptBody(form({ inwardShift: 'DAY_SHIFT', lines: [line({ expiry: 'NONE', expiryDate: '2030-01-01' })] }), { receiptType: 'FULL', defaultLocationId: 'bin' });
    expect(body).toEqual({
      grDate: '2027-01-01',
      shopId: 's1',
      receiptType: 'FULL',
      receiptSource: 'OUTSIDE',
      inwardShift: 'DAY_SHIFT',
      supplierName: 'Sri Traders',
      items: [{ productId: 'p1', quantity: 2, uom: 'KG', purchaseRate: 50, storageLocationId: 'bin' }],
    });
    expect(receiptBody(form({ lines: [line({ expiryDate: '2030-01-01', batchNumber: ' B1 ' })] }), { purchaseOrderId: 'po', receiptType: 'PARTIAL', defaultLocationId: 'bin' })).toMatchObject({
      receiptSource: 'PURCHASE_ORDER',
      purchaseOrderId: 'po',
      items: [{ expiryDate: '2030-01-01', batchNumber: 'B1' }],
    });
  });

  it('puts the server’s field messages on the right line', () => {
    expect(lineErrors({ 'items.1.quantity': 'Too many', supplierName: 'Required' }, [{ lineId: 'a' }, { lineId: 'b' }])).toEqual({ b: { quantity: 'Too many' } });
  });

  it('fills the form again from a queued request, and gives kept lines an id', () => {
    const again = receiptFormFromPayload({ shopId: 's1', grDate: '2027-01-01', supplierName: 'A', items: [{ productId: 'p1', quantity: 3, uom: 'KG', purchaseRate: 5, storageLocationId: 'bin' }] });
    expect(again.lines[0]).toMatchObject({ productId: 'p1', quantity: '3', purchaseRate: '5', expiryDate: '' });
    expect(withLineIds([{ ...line(), lineId: undefined }])[0]!.lineId).toBeTruthy();
  });
});

describe('an order laid over the form', () => {
  it('keeps only lines that are there and are not for another order', () => {
    expect(keepsEnteredLines(2, true, null)).toBe(true);
    expect(keepsEnteredLines(2, false, null)).toBe(false);
    expect(keepsEnteredLines(0, true, null)).toBe(false);
    expect(keepsEnteredLines(2, false, { linesOrderId: 'po1', orderId: 'po1' })).toBe(true);
    // Emptied by "Not against a purchase order", or entered for another order.
    expect(keepsEnteredLines(0, true, { linesOrderId: '', orderId: 'po1' })).toBe(false);
    expect(keepsEnteredLines(2, true, { linesOrderId: 'po1', orderId: 'po2' })).toBe(false);
  });

  it('keeps the lines of a correction that are for no order, whichever order is picked', () => {
    // Typed or scanned since the order was left.
    expect(keepsEnteredLines(2, false, { linesOrderId: '', orderId: 'po2' })).toBe(true);
    // A refused receipt that never had an order.
    expect(keepsEnteredLines(2, false, { linesOrderId: undefined, orderId: 'po1' })).toBe(true);
  });
});
