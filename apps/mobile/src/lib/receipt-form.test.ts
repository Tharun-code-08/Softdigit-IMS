import { describe, expect, it } from 'vitest';
import type { CompanyField } from '@/lib/company-fields';
import { encodePoRemarks } from '@/lib/po-document';
import {
  addToReceipt,
  asOrdered,
  boxWords,
  countedProducts,
  emptyReceipt,
  enteredOf,
  isAllThere,
  isEmptyReceipt,
  isOver,
  keepsEnteredLines,
  leftOnOrder,
  linesAsKnown,
  lineValue,
  minusWaiting,
  neededBy,
  notAddedWords,
  orderedIn,
  orderLaidOver,
  placeOfReceived,
  rateOf,
  receiptBody,
  receiptFormFromPayload,
  receiptProblems,
  receivedIn,
  restoredReceipt,
  reviewOf,
  sameReceiptLines,
  splitLine,
  typeFromLines,
  unknownProducts,
  waitingOnPhone,
  withAllCame,
  withLineIds,
  withOther,
  withoutFilled,
  withoutReceiptLine,
  withReceiptLineBack,
  withReceivingShop,
  withRestOfOrder,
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
const problems = (over: Partial<ReceiptForm> = {}, more: { isPost?: boolean; hasPlace?: boolean; isForOrder?: boolean } = {}) => receiptProblems(form(over), { today: TODAY, isPost: false, hasPlace: true, ...more });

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

  it('lays an empty line for each product that is still to come', () => {
    expect([...leftOnOrder(order)]).toEqual([['p1', 15], ['p2', 0]]);
    const laid = orderLaidOver(order);
    expect(laid).toMatchObject({ shopId: 'town', supplierName: 'Sri Traders', orderId: 'po1' });
    expect(laid.lines.map(({ label, quantity, purchaseRate, remainingQty }) => [label, quantity, purchaseRate, remainingQty])).toEqual([['RICE1 — Basmati', '', '50', 15]]);
  });

  it('waits for what is left of a product on all its lines: each row says what came of the product, and not of its line', () => {
    const came = (rice: number) => ({ ...order, receiptProgress: [{ productId: 'p1', receivedQty: rice }, { productId: 'p2', receivedQty: 0 }, { productId: 'p1', receivedQty: rice }] });
    expect([3, 12, 15, 16].map((rice) => leftOnOrder(came(rice)).get('p1'))).toEqual([12, 3, 0, 0]);
    expect(orderLaidOver(came(3)).lines.map(({ productId, remainingQty }) => [productId, remainingQty])).toEqual([['p1', 12], ['p2', 4]]);
    // Nothing has come of an order without rows.
    expect([...leftOnOrder({ ...order, receiptProgress: [] })]).toEqual([['p1', 15], ['p2', 4]]);
  });

  describe('while other receipts for it wait on the phone', () => {
    const row = (id: string, quantity: number, more: object = {}) => ({ id, path: '/goods-receipts', state: 'pending', payload: { purchaseOrderId: 'po1', items: [{ productId: 'p1', quantity }, { productId: 'p2', quantity: 0.5 }] }, ...more });
    const leftBeside = (rows: ReturnType<typeof row>[], self: string[] = []) => minusWaiting(new Map([['p1', 15], ['p2', 4]]), waitingOnPhone(rows, 'po1', self));

    it('offers only what those do not hold, also of refused ones', () => {
      const rows = [row('a', 6), row('b', 2, { state: 'conflict' })];
      expect([...leftBeside(rows)]).toEqual([['p1', 7], ['p2', 3]]);
      expect(orderLaidOver({ ...order, receiptProgress: [] }, leftBeside(rows)).lines.map(({ productId, quantity, remainingQty }) => [productId, quantity, remainingQty])).toEqual([['p1', '', 7], ['p2', '', 3]]);
      // All of it waits.
      expect(orderLaidOver({ ...order, receiptProgress: [] }, leftBeside([row('a', 20)])).lines.map(({ productId }) => productId)).toEqual(['p2']);
    });

    it('counts the pieces of a receipt that is sent in boxes, as they stand in its form', () => {
      const boxes = row('boxes', 0, { payload: { purchaseOrderId: 'po1', items: [{ productId: 'p1', quantity: 1, uom: 'BOX' }] }, form: { lines: [line({ productId: 'p2', quantity: '' }), line({ quantity: '12' })] } });
      expect([...leftBeside([boxes])]).toEqual([['p1', 3], ['p2', 4]]);
      // A form that says something else is not the document that is sent.
      expect(leftBeside([{ ...boxes, form: { lines: [line({ productId: 'p2', quantity: '9' })] } } as typeof boxes]).get('p1')).toBe(14);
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
      const { lines } = withAllCame(orderLaidOver(fine).lines);
      expect(lines[0]).toMatchObject({ quantity: String(orderQty), remainingQty: orderQty });
      expect(problems({ lines }, { isForOrder: true })).toEqual({});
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

  it('puts back what the order has beside, empty and behind, so that it can be scanned and a mark stays on its line', () => {
    const open = { ...order, receiptProgress: [] };
    const saved = [line({ lineId: 'x', productId: 'p2', quantity: '1' })];
    const all = withRestOfOrder(saved, open);
    expect(all.map(({ lineId, quantity }) => [lineId, quantity])).toEqual([['x', '1'], ['po-p1', '']]);
    expect(addToReceipt(all, scanned, 1, { ...where, order: true }).kind).toBe('incremented');
    // Nobody has typed them, and what is typed in one of them counts.
    expect(sameReceiptLines(saved, all)).toBe(true);
    for (const more of [{ quantity: '0' }, { batchNumber: 'B' }, { purchaseRate: '51' }]) expect(sameReceiptLines(saved, [saved[0], { ...all[1], ...more }])).toBe(false);
    // A second batch is a line that somebody has made.
    expect(sameReceiptLines(all, splitLine(all, 'po-p1'))).toBe(false);
    expect(withRestOfOrder(all, open)).toBe(all);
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

describe('counting up what came of an order', () => {
  const order: OrderToReceive = {
    id: 'po1',
    shopId: 'town',
    supplier: 'Sri Traders',
    remarks: null,
    items: [
      { productId: 'rice', orderQty: 24, rate: 50, lineDescription: null, product: { productCode: 'RICE', description: 'Rice', uom: 'BAG' } },
      { productId: 'dal', orderQty: 50, rate: 20, lineDescription: null, product: { productCode: 'DAL', description: 'Toor dal', uom: 'PCS' } },
      { productId: 'milk', orderQty: 2, rate: 30, lineDescription: null, product: { productCode: 'MILK', description: 'Milk', uom: 'PCS' } },
    ],
  };
  const left = leftOnOrder(order);
  const laid = orderLaidOver(order).lines;
  const withNumbers = (numbers: Record<string, string>): ReceiptLine[] => laid.map((one) => ({ ...one, quantity: numbers[one.productId] ?? '' }));
  const forOrder = { isForOrder: true };
  const send = { purchaseOrderId: 'po1', receiptType: 'PARTIAL' as const, defaultLocationId: 'bin', own: [] };

  it('begins with nothing, and sends only what has come', () => {
    expect(laid.map(({ quantity, remainingQty }) => [quantity, remainingQty])).toEqual([['', 24], ['', 50], ['', 2]]);
    expect(problems({ lines: laid }, forOrder)).toEqual({ lines: 'Scan or type what came' });
    const lines = withNumbers({ rice: '0', dal: '12' });
    expect(problems({ lines }, forOrder)).toEqual({});
    expect(receiptBody(form({ lines }), send).items).toEqual([{ productId: 'dal', quantity: 12, uom: 'PCS', purchaseRate: 20, storageLocationId: 'bin' }]);
    // Without an order an empty line is a mistake, as before.
    expect(problems({ lines: [line({ quantity: '' })] })).toEqual({ 'lines.0.quantity': 'Enter a quantity greater than 0' });
  });

  it('never leaves out quietly what is half typed', () => {
    expect(problems({ lines: [{ ...laid[0], batchNumber: 'B-1' }, laid[1]] }, forOrder)).toEqual({ 'lines.0.quantity': 'Enter how many came, or 0' });
    for (const quantity of ['abc', '-1']) expect(problems({ lines: withNumbers({ rice: quantity, dal: '1' }) }, forOrder)).toEqual({ 'lines.0.quantity': 'Enter how many came, or 0' });
  });

  it('marks the line that was refused, although those before it were not sent', () => {
    const lines = withNumbers({ dal: '12', milk: '1' });
    expect([0, 1, 2].map((index) => placeOfReceived(lines, index, true))).toEqual([1, 2, 2]);
    expect(placeOfReceived(lines, 0, false)).toBe(0);
  });

  it('fills in all that came, but not over what is typed, and takes only that out again', () => {
    const { lines, filled } = withAllCame(withNumbers({ rice: '20', milk: '0' }));
    expect(lines.map(({ quantity }) => quantity)).toEqual(['20', '50', '0']);
    const changed = lines.map((one) => (one.productId === 'rice' ? { ...one, quantity: '21' } : one));
    expect(withoutFilled(changed, filled).map(({ quantity }) => quantity)).toEqual(['21', '', '0']);
    expect(withoutFilled([{ ...lines[1], quantity: '49' }], filled)[0].quantity).toBe('49');
    expect(withAllCame([line()]).filled.size).toBe(0);
  });

  it('shares what is left between two batches of a product', () => {
    const two = splitLine(withNumbers({ rice: '10' }), laid[0].lineId);
    expect(withAllCame(two).lines.slice(0, 2).map(({ quantity }) => quantity)).toEqual(['10', '14']);
    expect(withAllCame(two, laid[0].lineId).lines.slice(0, 2).map(({ quantity }) => quantity)).toEqual(['24', '']);
  });

  it('empties the only line of a product in its place, and takes a second one out', () => {
    const lines = withNumbers({ rice: '10' });
    const empty = withoutReceiptLine(lines, laid[0].lineId, true);
    expect(empty.map(({ quantity }) => quantity)).toEqual(['', '', '']);
    expect(withReceiptLineBack(empty, lines[0], 0)).toEqual(lines);
    const two = splitLine(lines, laid[0].lineId);
    const one = withoutReceiptLine(two, two[1].lineId, true);
    expect(one).toEqual(lines);
    expect(withReceiptLineBack(one, two[1], 1)).toEqual(two);
    expect(withoutReceiptLine([line()], 'a', false)).toEqual([]);
  });

  it('says what came in full, what is short, what was not counted and what is missing', () => {
    const lines = withNumbers({ rice: '20', milk: '2' }).map((one) => (one.productId === 'milk' ? { ...one, expiry: 'MANDATORY' as const } : one));
    const review = reviewOf(lines, order, left);
    expect(review).toEqual({
      inFull: 1,
      short: [{ key: 'rice', lineId: 'po-rice', label: 'RICE — Rice', text: '20 of 24 BAG' }],
      notCounted: [{ key: 'dal', lineId: 'po-dal', label: 'DAL — Toor dal', text: '0 of 50 PCS' }],
      needed: [{ key: 'po-milk', lineId: 'po-milk', label: 'MILK — Milk', text: 'expiry date' }],
    });
    expect(isAllThere(review, [])).toBe(false);
    expect(countedProducts(lines, left)).toEqual({ counted: 2, all: 3 });
    // A product without a line is told too.
    expect(reviewOf([lines[0]], order, left).notCounted.map(({ key, lineId }) => [key, lineId])).toEqual([['dal', null], ['milk', null]]);
  });

  it('has nothing to look at once all of it is in, but for goods that are not on the order', () => {
    const review = reviewOf(withAllCame(laid).lines, order, left);
    expect(review).toMatchObject({ inFull: 3, short: [], notCounted: [], needed: [] });
    expect(isAllThere(review, [])).toBe(true);
    const others = withOther(withOther([], { code: 'PEN', label: 'PEN — Blue pen', quantity: 1 }), { code: 'PEN', label: 'PEN — Blue pen', quantity: 12 });
    expect(others).toEqual([{ code: 'PEN', label: 'PEN — Blue pen', quantity: 13 }]);
    expect(isAllThere(review, others)).toBe(false);
  });

  it('asks for serial numbers and a date only where something came', () => {
    const phone = line({ serialised: true, serials: ['S1'], expiry: 'MANDATORY' });
    expect([neededBy(phone), neededBy({ ...phone, expiryDate: '2030-01-01' }), neededBy({ ...phone, quantity: '' }), neededBy(line())]).toEqual(['expiry date, serial numbers', 'serial numbers', null, null]);
  });

  it('says why a scan adds nothing', () => {
    const words = (lines: ReceiptLine[], quantity: number, isWaiting = false) => {
      const outcome = addToReceipt(lines, { ...scanned, productId: 'rice' }, quantity, { ...where, order: true });
      return 'left' in outcome ? notAddedWords(outcome, { code: 'RICE', quantity, entered: enteredOf(lines, 'rice'), isWaiting }) : null;
    };
    const REST = 'The order has no more. Keep the rest apart: receive it without the order, or have the order changed.';
    expect(words(withNumbers({ rice: '24' }), 1)).toBe(`All 24 of RICE are entered. ${REST}`);
    expect(words(withNumbers({ rice: '20' }), 12)).toBe('RICE: only 4 still to come, and this pack holds 12. Type the quantity.');
    expect(words([], 1)).toBe('Not on this order: RICE');
    expect(words([], 1, true)).toMatch(/waits on this phone already/);
    expect(words([{ ...laid[0], remainingQty: 0 }], 1)).toBe(`All of RICE has come already. ${REST}`);
    expect([isOver({ ...laid[0], remainingQty: 0 }), isOver(laid[0]), isOver({ ...laid[0], remainingQty: 0, quantity: '1' }), isOver(line())]).toEqual([true, false, false, false]);
    // Hidden, it would hold up the save and nobody would see why.
    expect(isOver({ ...laid[0], remainingQty: 0, batchNumber: 'B-1' })).toBe(false);
  });

  it('goes on with a receipt of an earlier version: its lines are full, and nothing is known to be beside the order', () => {
    const back = restoredReceipt({ shopId: 'town', orderId: 'po1', lines: [{ ...line(), lineId: 'po-p1', quantity: '15' }] }, emptyReceipt('home', TODAY));
    expect(back).toMatchObject({ isCounted: false, others: [], lines: [{ quantity: '15' }] });
    const now = { ...emptyReceipt('town', TODAY), orderId: 'po1', lines: laid, isCounted: true, others: [{ code: 'PEN', label: 'Pen', quantity: 1 }] };
    expect(restoredReceipt(JSON.parse(JSON.stringify(now)), emptyReceipt('home', TODAY))).toMatchObject({ isCounted: true, others: now.others });
  });

  describe('that was ordered in boxes', () => {
    // 1 BOX of 12 at 100 is 12 pieces at 8.33, which are worth 99.96.
    const inBoxes = (more: Partial<OrderToReceive['items'][number]> = {}, remarks: string | null = null): ReceiptLine =>
      orderLaidOver({ ...order, remarks, items: [{ productId: 'pen', orderQty: 24, rate: 8.33, lineDescription: null, entryUom: 'BOX', entryQuantity: 2, entryRate: 100, product: { productCode: 'PEN', description: 'Pen', uom: 'PCS' }, ...more }] }).lines[0];
    const sent = (quantity: string, more: Partial<ReceiptLine> = {}, of = inBoxes()) => asOrdered({ ...of, quantity, ...more });

    it('goes in boxes at the rate of a box', () => {
      expect([sent('12'), sent('24')]).toEqual([{ quantity: 1, uom: 'BOX', purchaseRate: 100 }, { quantity: 2, uom: 'BOX', purchaseRate: 100 }]);
      expect([lineValue({ ...inBoxes(), quantity: '12' }), boxWords({ ...inBoxes(), quantity: '12' })]).toEqual([100, '1 BOX of 12']);
    });

    it('goes in pieces where it comes to no whole box, or somebody has typed another rate', () => {
      expect(sent('13')).toEqual({ quantity: 13, uom: 'PCS', purchaseRate: 8.33 });
      expect(sent('12', { purchaseRate: '9' })).toEqual({ quantity: 12, uom: 'PCS', purchaseRate: 9 });
      expect(boxWords({ ...inBoxes(), quantity: '13' })).toBeNull();
      // A line kept by an earlier version knows nothing of boxes.
      expect(sent('12', { orderedIn: undefined, orderRate: undefined })).toEqual({ quantity: 12, uom: 'PCS', purchaseRate: 8.33 });
    });

    it('goes in part of a box only where all of it was ordered so', () => {
      const half = inBoxes({ orderQty: 30, entryQuantity: 2.5 });
      expect([sent('30', {}, half), sent('18', {}, half)]).toEqual([{ quantity: 2.5, uom: 'BOX', purchaseRate: 100 }, { quantity: 18, uom: 'PCS', purchaseRate: 8.33 }]);
    });

    it('comes out even where the size is a fraction, as 400 g of what is kept in kg', () => {
      const grams = inBoxes({ orderQty: 0.4, rate: 250, entryUom: 'G', entryQuantity: 400, entryRate: 0.25 });
      expect(sent('0.4', {}, grams)).toEqual({ quantity: 400, uom: 'G', purchaseRate: 0.25 });
      expect(boxWords({ ...grams, quantity: '0.4' })).toBeNull();
      // Three boxes for ten pieces: one box is no number of pieces.
      const odd = inBoxes({ orderQty: 10, entryQuantity: 3 });
      expect([sent('10', {}, odd).quantity, sent('3.3333', {}, odd).uom]).toEqual([3, 'PCS']);
    });

    it('takes the GST out of the rate of a box too', () => {
      const remarks = encodePoRemarks('', { pricesIncludeTax: true, lineItemTaxes: [{ lineIndex: 0, productId: 'pen', taxPercent: 25 }] });
      expect(sent('12', {}, inBoxes({}, remarks))).toEqual({ quantity: 1, uom: 'BOX', purchaseRate: 80 });
      // To the paisa, a gram at 0.0368 would be one at 0.04, and the 14.72 of them 16.
      const grams = inBoxes({ orderQty: 0.4, rate: 46, entryUom: 'G', entryQuantity: 400, entryRate: 0.046 }, remarks);
      expect(sent('0.4', {}, grams)).toEqual({ quantity: 400, uom: 'G', purchaseRate: 0.0368 });
      expect(lineValue({ ...grams, quantity: '0.4' })).toBeCloseTo(14.72);
    });

    it('is read from text as well, and not at all where a part of it is missing', () => {
      expect(orderedIn('24.0000', { entryUom: 'BOX', entryQuantity: '2.0000', entryRate: '100.0000' })).toEqual({ uom: 'BOX', size: 12, units: 2, rate: 100 });
      for (const entered of [{}, { entryUom: null, entryQuantity: null, entryRate: null }, { entryUom: 'BOX', entryQuantity: 2, entryRate: null }]) expect(orderedIn(24, entered)).toBeUndefined();
    });
  });
});
