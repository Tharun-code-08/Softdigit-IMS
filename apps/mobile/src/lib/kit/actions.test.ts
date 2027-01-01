import { describe, expect, it } from 'vitest';
import { actionsFor, appliesTo, isOffered, needs, withoutAction, type ActionContext, type RecordAction } from './actions';
import { CREDIT_NOTE_ACTIONS } from './actions/credit-note';
import { CUSTOMER_RETURN_ACTIONS } from './actions/customer-return';
import { DAMAGE_REPORT_ACTIONS } from './actions/damage-report';
import { DELIVERY_NOTE_ACTIONS } from './actions/delivery-note';
import { EWAY_BILL_ACTIONS, type EwayBillFacts } from './actions/eway-bill';
import { GOODS_ISSUE_ACTIONS } from './actions/goods-issue';
import { GOODS_RECEIPT_ACTIONS } from './actions/goods-receipt';
import { INVOICE_ACTIONS, type InvoiceFacts } from './actions/invoice';
import { MATERIAL_REQUEST_ACTIONS } from './actions/material-request';
import { PAYMENT_ACTIONS } from './actions/payment';
import { closedAs, POS_SHIFT_ACTIONS } from './actions/pos-shift';
import { PURCHASE_ORDER_ACTIONS } from './actions/purchase-order';
import { fulfilledWith, leftToShip, SALES_ORDER_ACTIONS, type OrderFacts } from './actions/sales-order';
import { QUOTATION_ACTIONS } from './actions/sales-quotation';
import { STOCK_COUNT_ACTIONS } from './actions/stock-count';
import { STOCK_TRANSFER_ACTIONS } from './actions/stock-transfer';
import { STORE_DAY_ACTIONS, submittedAs, type StoreDayFacts } from './actions/store-day';
import { SUPPLIER_BILL_ACTIONS } from './actions/supplier-bill';
import { SUPPLIER_PAYMENT_ACTIONS } from './actions/supplier-payment';
import { SUPPLIER_RETURN_ACTIONS } from './actions/supplier-return';
import { filesIn } from './source-files';

/** Somebody who may do everything, in a company that has everything switched on but what is named in `off`. */
const person = ({ off = [], ...more }: Partial<ActionContext> & { off?: string[] } = {}): ActionContext => ({
  me: { id: 'me', role: 'OWNER' }, can: () => true, usable: (name) => !off.includes(name), sees: (name) => !off.includes(name), serverCan: () => true, isReadOnly: false, ...more,
});
const withRights = (...rights: string[]) => person({ me: { id: 'me', role: 'SALES' }, can: (right) => rights.includes(right) });
/** The main action, and the ids of the rest. */
function offer<T, Id extends string>(actions: readonly RecordAction<T, Id>[], record: T, now = person()): [Id | null, Id[]] {
  const { main, rest } = actionsFor(actions, record, now);
  return [main?.id ?? null, rest.map(({ id }) => id)];
}

describe('the actions of a page', () => {
  type Box = { status: string };
  const actions: RecordAction<Box, 'open' | 'note' | 'burn'>[] = [
    { id: 'burn', label: 'Burn', tone: 'danger', when: () => true, may: needs('box:write') },
    { id: 'note', label: 'Note', isAside: true, when: () => true, may: () => true, onEndedPlan: 'stays' },
    { id: 'open', label: ({ status }) => `Open ${status}`, when: ({ status }) => status === 'SHUT', may: needs('box:write') },
  ];

  it('have one that is the main one: never what takes something away, nor what only stands beside it', () => {
    expect(offer(actions, { status: 'SHUT' })).toEqual(['open', ['burn', 'note']]);
    expect(offer(actions, { status: 'OPEN' })).toEqual([null, ['burn', 'note']]);
    expect(actionsFor(actions, { status: 'SHUT' }, person()).main?.label).toBe('Open SHUT');
  });

  it('can be looked for, and one of them left out', () => {
    const offered = actionsFor(actions, { status: 'SHUT' }, person());
    expect([isOffered(offered, 'open'), isOffered(offered, 'note'), isOffered(withoutAction(offered, 'open'), 'open')]).toEqual([true, true, false]);
    expect(withoutAction(offered, 'note')).toMatchObject({ main: { id: 'open' }, rest: [{ id: 'burn' }] });
  });

  it('are left out without the right, and when the plan has ended, but for what saves nothing', () => {
    expect(offer(actions, { status: 'SHUT' }, withRights())).toEqual([null, ['note']]);
    expect(offer(actions, { status: 'SHUT' }, person({ isReadOnly: true }))).toEqual([null, ['note']]);
  });
});

describe('a sales order', () => {
  const order = (more: Partial<OrderFacts> = {}): OrderFacts => ({ id: 'o1', soNumber: 'SO-1', status: 'CONFIRMED', customerId: 'c1', items: [{ id: 'l1', quantity: 2, shippedQty: 0 }], ...more });
  const offered = (more?: Partial<OrderFacts>, now?: ActionContext) => offer(SALES_ORDER_ACTIONS, order(more), now);

  it('is confirmed or deleted as a draft', () => {
    expect(offered({ status: 'DRAFT' })).toEqual(['confirm', ['delete']]);
  });

  it('is delivered with Dispatch, and fulfilled without it', () => {
    expect(offered()).toEqual(['deliver', ['invoice', 'cancel']]);
    expect(offered({}, person({ off: ['dispatch'] }))).toEqual(['fulfil', ['invoice', 'cancel']]);
  });

  it('is cancelled only while nothing of it has shipped or been billed, as the server has it', () => {
    expect(offered({ items: [{ id: 'l1', quantity: 2, shippedQty: 1 }] })[1]).not.toContain('cancel');
    expect(offered({ invoices: [{ status: 'ISSUED' }] })).toEqual(['deliver', []]);
    expect(offered({ invoices: [{ status: 'VOID' }] })).toEqual(['deliver', ['invoice', 'cancel']]);
  });

  it('is billed once, and not when its goods left on a delivery note', () => {
    expect(offered({ status: 'FULFILLED' })).toEqual(['invoice', []]);
    expect(offered({ status: 'FULFILLED', deliveryNotes: [{ status: 'POSTED' }] })).toEqual([null, []]);
    expect(offered({ status: 'FULFILLED', customerId: null })).toEqual([null, []]);
    expect(offered({ status: 'FULFILLED' }, withRights('billing:write'))).toEqual(['invoice', []]);
    expect(offered({ status: 'FULFILLED' }, person({ off: ['invoices'] }))).toEqual([null, []]);
  });

  it('offers nothing once it is closed or cancelled', () => {
    for (const status of ['CLOSED', 'CANCELLED']) expect(offered({ status })).toEqual([null, []]);
  });

  it('counts as fulfilled by oneself only with the serial numbers one has named', () => {
    const shipped = order({ status: 'FULFILLED', items: [{ id: 'l1', quantity: 2, shippedQty: 2, serialNumbers: ['A', 'B'] }] });
    expect(fulfilledWith([{ itemId: 'l1', serialNumbers: ['B', 'A'] }])(shipped)).toBe('done');
    expect(fulfilledWith([{ itemId: 'l1', serialNumbers: [' a', 'b'] }])(shipped)).toBe('done');
    expect(fulfilledWith([])(shipped)).toBe('done');
    expect(fulfilledWith([{ itemId: 'l1', serialNumbers: ['A', 'C'] }])(shipped)).toBe('other');
    expect(fulfilledWith([])(order())).toBe('open');
    expect(leftToShip({ quantity: 1.1, shippedQty: 0.3 })).toBe(0.8);
  });
});

describe('a bill', () => {
  const bill = (more: Partial<InvoiceFacts> = {}): InvoiceFacts => ({ id: 'i1', invoiceNumber: 'INV-1', status: 'ISSUED', balance: 100, customer: { email: 'a@b.in' }, ...more });

  it('is paid first of all while something is open', () => {
    expect(offer(INVOICE_ACTIONS, bill())).toEqual(['receive-payment', ['email', 'ask-for-payment', 'return-goods', 'give-credit', 'make-eway-bill']]);
    expect(offer(INVOICE_ACTIONS, bill({ status: 'PAID', balance: 0 }))).toEqual([null, ['email', 'return-goods', 'give-credit', 'make-eway-bill']]);
  });

  it('is emailed only to an address, and nothing is done with a void one', () => {
    expect(offer(INVOICE_ACTIONS, bill({ customer: { email: ' ' } }))[1]).not.toContain('email');
    expect(offer(INVOICE_ACTIONS, bill({ status: 'VOID' }))).toEqual([null, []]);
  });
});

it('a purchase order needs both rights to be confirmed, and is emailed and received once it is', () => {
  const po = (status: string, lifecycleStatus = status) => ({ id: 'p1', poNumber: 'PO-1', status, lifecycleStatus });
  expect(offer(PURCHASE_ORDER_ACTIONS, po('DRAFT'))).toEqual(['confirm', ['cancel']]);
  expect(offer(PURCHASE_ORDER_ACTIONS, po('DRAFT'), withRights('purchase_order:create'))).toEqual([null, ['cancel']]);
  expect(offer(PURCHASE_ORDER_ACTIONS, po('CONFIRMED', 'PARTIALLY_RECEIVED'))).toEqual(['receive', ['email']]);
  expect(offer(PURCHASE_ORDER_ACTIONS, po('CONFIRMED', 'FULLY_RECEIVED'))).toEqual([null, ['email']]);
});

it('a quote is sent where something reaches the customer, and else agreed face to face', () => {
  const quote = (status: string, sendBy?: 'email' | 'none') => ({ id: 'q1', quoteNumber: 'Q-1', status, sendBy });
  expect(offer(QUOTATION_ACTIONS, quote('DRAFT', 'email'))).toEqual(['send', ['agree-in-person', 'delete']]);
  expect(offer(QUOTATION_ACTIONS, quote('DRAFT', 'none'))).toEqual(['agree-in-person', ['delete']]);
  expect(offer(QUOTATION_ACTIONS, quote('SENT', 'email'))).toEqual(['convert', ['agree', 'cancel']]);
  expect(offer(QUOTATION_ACTIONS, quote('CONVERTED', 'email'))).toEqual([null, []]);
});

describe('stock', () => {
  it('moves once with each document', () => {
    for (const status of ['DRAFT', 'POSTED']) {
      const post = status === 'DRAFT' ? 'post' : null;
      expect(offer(GOODS_ISSUE_ACTIONS, { id: 'x', giNumber: 'GI-1', status })[0]).toBe(post);
      expect(offer(STOCK_TRANSFER_ACTIONS, { id: 'x', transferNumber: 'ST-1', status })[0]).toBe(post);
      expect(offer(DAMAGE_REPORT_ACTIONS, { id: 'x', damageNumber: 'D-1', status, damagedQuantity: 1 })[0]).toBe(post);
    }
  });

  it('is billed and sent back from a receipt that is posted', () => {
    const receipt = { id: 'g1', grNumber: 'GR-118', status: 'POSTED' };
    expect(offer(GOODS_RECEIPT_ACTIONS, receipt)).toEqual(['make-bill', ['return-to-supplier']]);
    expect(offer(GOODS_RECEIPT_ACTIONS, { ...receipt, supplierBills: [{}] })).toEqual([null, ['return-to-supplier']]);
    expect(GOODS_RECEIPT_ACTIONS[0].step?.ask?.({ ...receipt, status: 'DRAFT' })).toMatchObject({ title: 'Post receipt GR-118?', message: 'Stock goes up.' });
  });

  it('is counted by one and approved by another', () => {
    const count = (status: string, approvalAssigneeId: string, startedById = 'ravi') => ({ id: 's1', sessionNumber: 'SC-1', status, approvalAssigneeId, startedById, assignedCounterIds: [startedById] });
    expect(offer(STOCK_COUNT_ACTIONS, count('COUNTING', 'asha'))).toEqual(['submit', ['cancel']]);
    expect(offer(STOCK_COUNT_ACTIONS, count('COUNTING', 'me'))).toEqual([null, ['cancel']]);
    expect(offer(STOCK_COUNT_ACTIONS, count('PENDING_APPROVAL', 'me'))).toEqual(['approve', ['send-back', 'cancel']]);
    expect(offer(STOCK_COUNT_ACTIONS, count('PENDING_APPROVAL', 'asha'))).toEqual([null, ['cancel']]);
    // Only who is on the count, or a manager, can cancel it.
    expect(offer(STOCK_COUNT_ACTIONS, count('COUNTING', 'asha', 'me'), withRights('stock_count:write'))).toEqual(['submit', ['cancel']]);
    expect(offer(STOCK_COUNT_ACTIONS, count('COUNTING', 'asha'), withRights('stock_count:write'))).toEqual(['submit', []]);
  });
});

describe('other documents', () => {
  it('a return to a supplier is emailed, or posted at once when it is from no receipt', () => {
    const back = { id: 'r1', returnNumber: 'SR-1', status: 'DRAFT', supplier: { email: 'a@b.in' }, goodsReceipt: { id: 'g1' } };
    expect(offer(SUPPLIER_RETURN_ACTIONS, back)).toEqual(['submit', ['cancel']]);
    expect(offer(SUPPLIER_RETURN_ACTIONS, { ...back, supplier: { email: '' }, goodsReceipt: null })).toEqual(['post', ['cancel']]);
    expect(offer(SUPPLIER_RETURN_ACTIONS, { ...back, status: 'SUBMITTED' })).toEqual(['acknowledge', ['email-again', 'cancel']]);
  });

  it('a return of a customer gives money back once it is posted', () => {
    const back = { id: 'r1', returnNumber: 'CR-1', status: 'POSTED', canHandBack: 50 };
    expect([offer(CUSTOMER_RETURN_ACTIONS, back), offer(CUSTOMER_RETURN_ACTIONS, { ...back, canHandBack: 0 })]).toEqual([['hand-back', []], [null, []]]);
  });

  it('a delivery is posted, and then billed once', () => {
    const note = { id: 'd1', dnNumber: 'DN-1', status: 'DRAFT' };
    expect(offer(DELIVERY_NOTE_ACTIONS, note)).toEqual(['post', ['make-eway-bill', 'cancel']]);
    expect(offer(DELIVERY_NOTE_ACTIONS, { ...note, status: 'POSTED' })).toEqual(['invoice', ['make-eway-bill']]);
    expect(offer(DELIVERY_NOTE_ACTIONS, { ...note, status: 'POSTED', invoices: [{ status: 'PAID' }] })).toEqual([null, ['make-eway-bill']]);
  });

  it('an e-way bill follows what the portal can do, and for how long', () => {
    const portal = { enabled: true, abilities: ['generate', 'cancel', 'vehicle'] };
    const bill = (more: Partial<EwayBillFacts>): EwayBillFacts => ({ id: 'e1', documentNumber: 'INV-1', status: 'DRAFT', provider: null, generatedAt: null, portal, ...more });
    expect(offer(EWAY_BILL_ACTIONS, bill({}))).toEqual(['generate', ['record-number', 'change-transport', 'cancel']]);
    expect(offer(EWAY_BILL_ACTIONS, bill({ portal: null }))).toEqual(['record-number', ['change-transport', 'cancel']]);
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString();
    expect(offer(EWAY_BILL_ACTIONS, bill({ status: 'GENERATED', provider: 'NIC', generatedAt: hoursAgo(1) }))).toEqual([null, ['change-vehicle', 'cancel']]);
    expect(offer(EWAY_BILL_ACTIONS, bill({ status: 'GENERATED', provider: 'NIC', generatedAt: hoursAgo(25) }))).toEqual([null, ['change-vehicle']]);
    expect(offer(EWAY_BILL_ACTIONS, bill({ status: 'GENERATED', generatedAt: hoursAgo(99) }))).toEqual([null, ['cancel']]);
  });

  it('a request is ordered while something of it is still to buy', () => {
    const request = { id: 'm1', requestNumber: 'MR-1', status: 'APPROVED', purpose: 'PURCHASE', items: [{ quantity: '5', orderedQuantity: '2' }] };
    expect(offer(MATERIAL_REQUEST_ACTIONS, request)).toEqual(['order', ['cancel']]);
    expect(offer(MATERIAL_REQUEST_ACTIONS, { ...request, items: [{ quantity: 5, orderedQuantity: 5 }] })).toEqual([null, ['cancel']]);
    expect(offer(MATERIAL_REQUEST_ACTIONS, { ...request, status: 'PENDING_APPROVAL' })).toEqual([null, []]);
  });

  it('what is owed on a supplier bill is paid', () => {
    const bill = { id: 'b1', billNumber: 'SB-1', status: 'ISSUED', toPay: 10 };
    expect([offer(SUPPLIER_BILL_ACTIONS, bill), offer(SUPPLIER_BILL_ACTIONS, { ...bill, toPay: 0 })]).toEqual([['pay', []], [null, []]]);
  });
});

describe('counted cash', () => {
  const day = (more: Partial<StoreDayFacts>): StoreDayFacts => ({ id: 'd', status: 'PENDING_APPROVAL', submittedById: 'me', actualCash: '500.00', shifts: [], ...more });

  it('is one’s own only with the same count and the same person', () => {
    expect(submittedAs(500, 'me')(day({}))).toBe('done');
    expect(submittedAs(500, 'me')(day({ actualCash: '700.00' }))).toBe('other');
    expect(submittedAs(500, 'me')(day({ submittedById: 'asha' }))).toBe('other');
    expect(submittedAs(500, 'me')(day({ status: 'REJECTED' }))).toBe('open');
    expect(closedAs(500, 'me')({ id: 's', status: 'CLOSED', actualCash: 500, closedById: 'asha' })).toBe('other');
    expect(closedAs(500, 'me')({ id: 's', status: 'OPEN', actualCash: null })).toBe('open');
  });

  it('is approved by an owner or admin who did not count it, and sent in once every shift is closed', () => {
    expect(offer(STORE_DAY_ACTIONS, day({ submittedById: 'asha' }))).toEqual(['approve', ['send-back']]);
    expect(offer(STORE_DAY_ACTIONS, day({}))).toEqual([null, []]);
    expect(offer(STORE_DAY_ACTIONS, day({ submittedById: 'asha' }), person({ me: { id: 'me', role: 'SALES' } }))).toEqual([null, []]);
    expect(offer(STORE_DAY_ACTIONS, day({ status: 'DRAFT', shifts: [{ status: 'OPEN' }] }))).toEqual([null, []]);
    expect(offer(STORE_DAY_ACTIONS, day({ status: 'DRAFT', shifts: [{ status: 'CLOSED' }] }))).toEqual(['submit', []]);
  });
});

describe('every kind', () => {
  const ALL: Record<string, readonly RecordAction<never>[]> = {
    'credit-note': CREDIT_NOTE_ACTIONS, 'customer-return': CUSTOMER_RETURN_ACTIONS, 'damage-report': DAMAGE_REPORT_ACTIONS, 'delivery-note': DELIVERY_NOTE_ACTIONS, 'eway-bill': EWAY_BILL_ACTIONS,
    'goods-issue': GOODS_ISSUE_ACTIONS, 'goods-receipt': GOODS_RECEIPT_ACTIONS, invoice: INVOICE_ACTIONS, 'material-request': MATERIAL_REQUEST_ACTIONS, payment: PAYMENT_ACTIONS, 'pos-shift': POS_SHIFT_ACTIONS,
    'purchase-order': PURCHASE_ORDER_ACTIONS, 'sales-order': SALES_ORDER_ACTIONS, 'sales-quotation': QUOTATION_ACTIONS, 'stock-count': STOCK_COUNT_ACTIONS, 'stock-transfer': STOCK_TRANSFER_ACTIONS,
    'store-day': STORE_DAY_ACTIONS, 'supplier-bill': SUPPLIER_BILL_ACTIONS, 'supplier-payment': SUPPLIER_PAYMENT_ACTIONS, 'supplier-return': SUPPLIER_RETURN_ACTIONS,
  };

  it('has its file, and stands in this test', () => {
    const files = filesIn('src/lib/kit/actions').map((file) => file.slice('src/lib/kit/actions/'.length, -'.ts'.length)).filter((name) => name !== 'index');
    expect(Object.keys(ALL).sort()).toEqual(files.sort());
  });

  it('has a key for each time where a step sends an email, or can come again after it was sent back', () => {
    const again = Object.entries(ALL).flatMap(([kind, actions]) => actions.filter(({ step }) => step?.isRepeatable).map(({ id }) => `${kind} ${id}`));
    expect(again.sort()).toEqual([
      'invoice email', 'material-request submit', 'purchase-order email', 'sales-quotation resend', 'sales-quotation send', 'stock-count send-back', 'stock-count submit', 'store-day send-back',
      'store-day submit', 'supplier-return email-again', 'supplier-return submit',
    ]);
    // What the record does not show can only be tried again, so it needs such a key.
    for (const actions of Object.values(ALL)) for (const { step } of actions) if (step && !step.stands) expect(step.isRepeatable).toBe(true);
  });

  it('names each action once', () => {
    for (const actions of Object.values(ALL)) expect(new Set(actions.map(({ id }) => id)).size).toBe(actions.length);
  });
});

it('a page that draws its buttons by hand can ask for one rule', () => {
  expect(appliesTo(SALES_ORDER_ACTIONS, 'confirm', { id: 'o', soNumber: 'SO', status: 'DRAFT', customerId: null, items: [] })).toBe(true);
});
