import { describe, expect, it } from 'vitest';
import type { CompanyField } from '@/lib/company-fields';
import {
  addToReceipt,
  emptyReceipt,
  isEmptyReceipt,
  keepsEnteredLines,
  leftOnOrder,
  linesAsKnown,
  minusWaiting,
  orderLaidOver,
  rateOf,
  receiptBody,
  receiptFormFromPayload,
  receiptProblems,
  receivedIn,
  restoredReceipt,
  sameReceiptLines,
  splitLine,
  typeFromLines,
  unknownProducts,
  waitingOnPhone,
  withLineIds,
  withReceivingShop,
  type OrderToReceive,
  type ReceiptForm,
  type ReceiptLine,
} from './receipt-form';

const TODAY = '2027-01-01';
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
const form = (over: Partial<ReceiptForm> = {}): ReceiptForm => ({ ...emptyReceipt('s1', TODAY), supplierName: 'Sri Traders', lines: [line()], ...over });
const scanned = { productId: 'p1', label: 'RICE1 — Basmati', uom: 'KG', purchaseRate: '50' };
const where = { order: false, storageLocationId: 'bin' };
const problems = (over: Partial<ReceiptForm> = {}, more: { isPost?: boolean; hasPlace?: boolean } = {}) => receiptProblems(form(over), { today: TODAY, isPost: false, hasPlace: true, ...more });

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
    expect(problems({ lines: [two[0]!, { ...two[1]!, quantity: '3' }] })).toEqual({ 'lines.0.quantity': 'Only 10 still to come on this order', 'lines.1.quantity': 'Only 10 still to come on this order' });
    expect(typeFromLines([two[0]!, { ...two[1]!, quantity: '2' }], new Map([['p1', 10]]))).toBe('FULL');
    expect(typeFromLines([two[0]!], new Map([['p1', 10]]))).toBe('PARTIAL');
    // A product of the order with no line at all is not received in full, but for one that has come already.
    expect(typeFromLines([line({ quantity: '10' })], new Map([['p1', 10], ['p2', 1]]))).toBe('PARTIAL');
    expect(typeFromLines([line({ quantity: '10' })], new Map([['p1', 10], ['p2', 0]]))).toBe('FULL');
    expect(typeFromLines([line()], null)).toBe('FULL');
  });

  it('asks for the rate of a product that has no purchase price', () => {
    expect([rateOf(50), rateOf('12.5'), rateOf(0), rateOf(undefined), rateOf('x')]).toEqual(['50', '12.5', '', '', '']);
    expect(problems({ lines: [line({ purchaseRate: rateOf(0) })] })).toHaveProperty(['lines.0.purchaseRate']);
    expect(problems({ lines: [line({ purchaseRate: '0' })] })).toEqual({});
  });
});

describe('what must be fixed before saving', () => {
  it('asks for an expiry date only where it is required, and only to post', () => {
    const needed = { lines: [line({ expiry: 'MANDATORY' as const })] };
    expect(problems(needed)).toEqual({});
    expect(problems(needed, { isPost: true })).toEqual({ 'lines.0.expiryDate': 'Choose the expiry date before posting' });
    for (const expiry of ['OPTIONAL', 'NONE', undefined] as const) expect(problems({ lines: [line({ expiry })] }, { isPost: true })).toEqual({});
  });

  it('marks everything at once, in each line', () => {
    expect(receiptProblems(emptyReceipt('', TODAY), { today: TODAY, isPost: false, hasPlace: true })).toEqual({ shopId: 'Choose the shop', supplierName: 'Supplier name is required', lines: 'Add at least one product' });
    expect(problems({ grDate: '2027-01-02' }).grDate).toMatch(/future/);
    const wrong = problems({ lines: [line(), line({ lineId: 'b', quantity: '0', purchaseRate: '1,250', expiryDate: '2030-02-30' }), line({ lineId: 'c', serialised: true, serials: ['S1'] })] });
    expect(Object.keys(wrong)).toEqual(['lines.1.quantity', 'lines.1.purchaseRate', 'lines.1.expiryDate', 'lines.2.serialNumbers']);
  });

  it('needs a storage place on each line, as far as the shop has none to start with', () => {
    expect(problems({}, { hasPlace: false })).toEqual({ 'lines.0.storageLocationId': 'Choose the storage area' });
    expect(problems({ lines: [line({ storageLocationId: 'rack' })] }, { hasPlace: false })).toEqual({});
  });
});

describe('the receipt sent to the server', () => {
  const send = { receiptType: 'FULL' as const, defaultLocationId: 'bin', own: [] };

  it('sends nothing empty, and no expiry date for goods that do not expire', () => {
    const body = receiptBody(form({ inwardShift: 'DAY_SHIFT', lines: [line({ expiry: 'NONE', expiryDate: '2030-01-01' })] }), send);
    expect(body).toEqual({
      grDate: TODAY,
      shopId: 's1',
      receiptType: 'FULL',
      receiptSource: 'OUTSIDE',
      inwardShift: 'DAY_SHIFT',
      supplierName: 'Sri Traders',
      items: [{ productId: 'p1', quantity: 2, uom: 'KG', purchaseRate: 50, storageLocationId: 'bin' }],
    });
    expect(receiptBody(form({ lines: [line({ expiryDate: '2030-01-01', batchNumber: ' B1 ' })] }), { ...send, purchaseOrderId: 'po', receiptType: 'PARTIAL' })).toMatchObject({
      receiptSource: 'PURCHASE_ORDER',
      purchaseOrderId: 'po',
      items: [{ expiryDate: '2030-01-01', batchNumber: 'B1' }],
    });
  });

  it('is written as an earlier build wrote it, or the queue would not know a document that it holds', () => {
    const body = receiptBody(form({ supplierRef: 'INV-7', remarks: 'Late', lines: [line({ batchNumber: 'B1' })] }), { ...send, purchaseOrderId: 'po' });
    expect(JSON.stringify(body)).toBe(
      '{"grDate":"2027-01-01","shopId":"s1","receiptType":"FULL","receiptSource":"PURCHASE_ORDER","purchaseOrderId":"po","supplierName":"Sri Traders","supplierRef":"INV-7","remarks":"Late","items":[{"productId":"p1","quantity":2,"uom":"KG","purchaseRate":50,"storageLocationId":"bin","batchNumber":"B1"}]}',
    );
  });

  it('carries the company’s own fields, and gives them back from a queued request', () => {
    const own: CompanyField[] = [{ fieldKey: 'weight', label: 'Weight', fieldType: 'number', required: true, sortOrder: 0, writable: true }];
    const body = receiptBody(form({ own: { weight: '2.5' } }), { ...send, own });
    expect(body.customFields).toEqual({ weight: 2.5 });
    expect(receiptFormFromPayload(body).own).toEqual({ weight: '2.5' });
    expect(receiptBody(form(), { ...send, own })).not.toHaveProperty('customFields');
  });

  it('fills the form again from a queued request, and gives kept lines an id', () => {
    const again = receiptFormFromPayload({ shopId: 's1', grDate: TODAY, supplierName: 'A', items: [{ productId: 'p1', quantity: 3, uom: 'KG', purchaseRate: 5, storageLocationId: 'bin' }] });
    expect(again.lines[0]).toMatchObject({ productId: 'p1', quantity: '3', purchaseRate: '5', expiryDate: '' });
    expect(withLineIds([{ ...line(), lineId: undefined }])[0]!.lineId).toBeTruthy();
  });
});

describe('a receipt that was kept', () => {
  it('comes back from the draft of an older version of the app', () => {
    const older = { shopId: 's1', grDate: '2026-12-31', supplierName: 'Sri Traders', lines: [{ productId: 'p1', label: 'RICE1 — Basmati', quantity: '2', uom: 'KG', purchaseRate: '50' }], idempotencyKey: 'm-1' };
    const back = restoredReceipt(older, emptyReceipt('home', TODAY));
    expect(back).toMatchObject({ shopId: 's1', grDate: '2026-12-31', supplierRef: '', inwardShift: '', own: {}, orderId: undefined });
    expect(back).not.toHaveProperty('idempotencyKey');
    expect(back.lines[0]).toMatchObject({ quantity: '2', expiryDate: '', batchNumber: '', storageLocationId: '' });
    expect(restoredReceipt(null, emptyReceipt('home', TODAY))).toEqual({ ...emptyReceipt('home', TODAY), orderId: undefined });
  });

  it('is worth keeping once something is typed, and against an order once there are lines', () => {
    expect(isEmptyReceipt(emptyReceipt('s1', TODAY))).toBe(true);
    for (const more of [{ supplierName: 'A' }, { remarks: 'x' }, { lines: [line()] }, { own: { weight: '1' } }]) expect(isEmptyReceipt({ ...emptyReceipt('s1', TODAY), ...more })).toBe(false);
    expect(isEmptyReceipt({ ...emptyReceipt('s1', TODAY), supplierName: 'A', orderId: 'po' })).toBe(true);
    expect(isEmptyReceipt({ ...emptyReceipt('s1', TODAY), supplierName: 'A' }, { isCorrection: true })).toBe(true);
  });

  it('chooses its storage places again in another shop', () => {
    expect(withReceivingShop(form({ lines: [line({ storageLocationId: 'rack' })] }), 's2')).toMatchObject({ shopId: 's2', lines: [{ quantity: '2', storageLocationId: '' }] });
  });
});

describe('an order laid over the form', () => {
  const order: OrderToReceive = {
    id: 'po1',
    shopId: 'town',
    supplier: 'Sri Traders',
    remarks: null,
    items: [
      { productId: 'p1', orderQty: 10, rate: 50, lineDescription: null, product: { productCode: 'RICE1', description: 'Basmati', uom: 'KG' } },
      { productId: 'p2', orderQty: 4, rate: 20, lineDescription: 'Toor dal' },
      { productId: 'p1', orderQty: 5, rate: 50, lineDescription: null },
    ],
    receiptProgress: [{ productId: 'p1', receivedQty: 0 }, { productId: 'p2', receivedQty: 4 }, { productId: 'p1', receivedQty: 0 }],
  };

  it('fills in a line for each product that is still to come', () => {
    expect([...leftOnOrder(order)]).toEqual([['p1', 15], ['p2', 0]]);
    const laid = orderLaidOver(order);
    expect(laid).toMatchObject({ shopId: 'town', supplierName: 'Sri Traders', orderId: 'po1' });
    expect(laid.lines.map(({ label, quantity, purchaseRate, remainingQty }) => [label, quantity, purchaseRate, remainingQty])).toEqual([['RICE1 — Basmati', '15', '50', 15]]);
  });

  it('waits for what is left of a product on all its lines: each row says what came of the product, and not of its line', () => {
    const came = (rice: number) => ({ ...order, receiptProgress: [{ productId: 'p1', receivedQty: rice }, { productId: 'p2', receivedQty: 0 }, { productId: 'p1', receivedQty: rice }] });
    expect([3, 12, 15, 16].map((rice) => leftOnOrder(came(rice)).get('p1'))).toEqual([12, 3, 0, 0]);
    expect(orderLaidOver(came(3)).lines.map(({ productId, quantity }) => [productId, quantity])).toEqual([['p1', '12'], ['p2', '4']]);
    // Nothing has come of an order without rows.
    expect([...leftOnOrder({ ...order, receiptProgress: [] })]).toEqual([['p1', 15], ['p2', 4]]);
  });

  describe('while other receipts for it wait on the phone', () => {
    const row = (id: string, quantity: number, more: object = {}) => ({ id, path: '/goods-receipts', state: 'pending', payload: { purchaseOrderId: 'po1', items: [{ productId: 'p1', quantity }, { productId: 'p2', quantity: 0.5 }] }, ...more });
    const leftBeside = (rows: ReturnType<typeof row>[], self: string[] = []) => minusWaiting(new Map([['p1', 15], ['p2', 4]]), waitingOnPhone(rows, 'po1', self));

    it('offers only what those do not hold, also of refused ones', () => {
      const rows = [row('a', 6), row('b', 2, { state: 'conflict' })];
      expect([...leftBeside(rows)]).toEqual([['p1', 7], ['p2', 3]]);
      expect(orderLaidOver({ ...order, receiptProgress: [] }, leftBeside(rows)).lines.map(({ productId, quantity, remainingQty }) => [productId, quantity, remainingQty])).toEqual([['p1', '7', 7], ['p2', '3', 3]]);
      // All of it waits.
      expect(orderLaidOver({ ...order, receiptProgress: [] }, leftBeside([row('a', 20)])).lines.map(({ productId }) => productId)).toEqual(['p2']);
    });

    it('takes nothing off for the document on the form itself', () => {
      const rows = [row('refused', 15, { state: 'conflict' }), row('other', 1)];
      expect([leftBeside(rows, ['key', 'refused']).get('p1'), leftBeside(rows, ['key']).get('p1')]).toEqual([14, 0]);
    });

    it('leaves out what has been sent, issues, other orders and receipts without one', () => {
      const others = [row('sent', 5, { state: 'done', payload: {} }), row('issue', 5, { path: '/goods-issues' }), row('other', 5, { payload: { purchaseOrderId: 'po2', items: [{ productId: 'p1', quantity: 5 }] } }), row('none', 5, { payload: { items: [{ productId: 'p1', quantity: 5 }] } })];
      expect([...leftBeside(others)]).toEqual([['p1', 15], ['p2', 4]]);
      expect(others.map(receivedIn)).toEqual([null, null, { orderId: 'po2', items: [{ productId: 'p1', quantity: 5 }] }, null]);
    });
  });

  it('fills in a quantity with four decimals as it is: one rounded up would be refused, and one rounded down leaves the order open', () => {
    for (const orderQty of [0.2512, 0.1236]) {
      const fine = { ...order, items: [{ ...order.items[0]!, orderQty }], receiptProgress: [{ productId: 'p1', receivedQty: 0 }] };
      const { lines } = orderLaidOver(fine);
      expect(lines[0]).toMatchObject({ quantity: String(orderQty), remainingQty: orderQty });
      expect(problems({ lines })).toEqual({});
      expect(typeFromLines(lines, leftOnOrder(fine))).toBe('FULL');
    }
  });

  it('learns the rest from the product and the order, and nothing of that counts as typed', () => {
    const facts = new Map([['p1', { productCode: 'RICE1', description: 'Basmati', uom: 'KG', isSerialised: true, expiryTracking: 'MANDATORY' as const }]]);
    const filled = [line({ uom: 'UNIT', label: 'Product' })];
    expect(unknownProducts(filled)).toEqual(['p1']);
    const known = linesAsKnown(filled, { facts, hasSerials: true, left: new Map([['p1', 7]]) });
    expect(known[0]).toMatchObject({ uom: 'KG', label: 'RICE1 — Basmati', serialised: true, expiry: 'MANDATORY', remainingQty: 7 });
    expect(unknownProducts(known)).toEqual([]);
    expect(sameReceiptLines(filled, known)).toBe(true);
    expect(sameReceiptLines(filled, [{ ...known[0]!, quantity: '3' }])).toBe(false);
    // What a scan has said already stays, and so does what was still to come while the order cannot be read.
    expect(linesAsKnown([line({ expiry: 'NONE', uom: 'BAG', remainingQty: 3 })], { facts, hasSerials: true, left: null })[0]).toMatchObject({ expiry: 'NONE', uom: 'BAG', remainingQty: 3 });
  });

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
