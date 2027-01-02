import { describe, expect, it } from 'vitest';
import { actionsFor, appliesTo, isOffered, needs, withoutAction, type ActionContext, type RecordAction } from './actions';
import { APPROVAL_ACTIONS, APPROVE, decidedBy, type ApprovalFacts } from './actions/approval';
import { CREDIT_NOTE_ACTIONS } from './actions/credit-note';
import { CUSTOMER_ACTIONS } from './actions/customer';
import { CUSTOMER_RETURN_ACTIONS } from './actions/customer-return';
import { DAMAGE_REPORT_ACTIONS, damageIsOver } from './actions/damage-report';
import { DELIVERY_NOTE_ACTIONS } from './actions/delivery-note';
import { cancelledAs, EWAY_BILL_ACTIONS, ewayHint, movedTo, recordedAs, type EwayBillFacts } from './actions/eway-bill';
import { GOODS_ISSUE_ACTIONS, issueIsOver } from './actions/goods-issue';
import { GOODS_RECEIPT_ACTIONS, receiptIsOver } from './actions/goods-receipt';
import { ASK_PORTAL, canAskPortal, INVOICE_ACTIONS, voidedAs, voidHint, type InvoiceFacts } from './actions/invoice';
import { INVITATION_ACTIONS, type InvitationFacts } from './actions/invitation';
import { MATERIAL_REQUEST_ACTIONS, movedFrom, newOrderOf, newTransferOf, orderedFrom, requestHint, requestIsOver, sentTo } from './actions/material-request';
import { PAYMENT_ACTIONS, receiptHint, reversedAs, type PaymentFacts } from './actions/payment';
import { PERSON_ACTIONS, type PersonFacts } from './actions/person';
import { closedAs, openedAs, POS_SHIFT_ACTIONS } from './actions/pos-shift';
import { changeHint, isCommitted, PURCHASE_ORDER_ACTIONS } from './actions/purchase-order';
import { cancelHint, fulfilledWith, leftToShip, SALES_ORDER_ACTIONS, type OrderFacts } from './actions/sales-order';
import { isUnreachable, QUOTATION_ACTIONS } from './actions/sales-quotation';
import { startStep, STOCK_COUNT_ACTIONS, takeOverStep } from './actions/stock-count';
import { STOCK_TRANSFER_ACTIONS } from './actions/stock-transfer';
import { toStocktake } from '@/lib/stock-count';
import { startedAs, STORE_DAY_ACTIONS, submittedAs, type StoreDayFacts } from './actions/store-day';
import { SUPPLIER_ACTIONS } from './actions/supplier';
import { SUPPLIER_BILL_ACTIONS, voidHint as supplierBillHint } from './actions/supplier-bill';
import { SUPPLIER_PAYMENT_ACTIONS, supplierPaymentHint } from './actions/supplier-payment';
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

  it('is confirmed, changed or deleted as a draft', () => {
    expect(offered({ status: 'DRAFT' })).toEqual(['confirm', ['change', 'delete']]);
  });

  it('is changed only with a server that can preview the change', () => {
    expect(offered({ status: 'DRAFT' }, person({ serverCan: () => false }))).toEqual(['confirm', ['delete']]);
  });

  it('is delivered with Dispatch, and fulfilled without it', () => {
    expect(offered()).toEqual(['deliver', ['invoice', 'cancel']]);
    expect(offered({}, person({ off: ['dispatch'] }))).toEqual(['fulfil', ['invoice', 'cancel']]);
  });

  it('is cancelled only while nothing of it has shipped or been billed, as the server has it', () => {
    expect(offered({ items: [{ id: 'l1', quantity: 2, shippedQty: 1 }] })).toEqual(['deliver', ['invoice', 'close-short']]);
    expect(offered({ invoices: [{ status: 'ISSUED' }] })).toEqual(['deliver', []]);
    expect(offered({ invoices: [{ status: 'VOID' }] })).toEqual(['deliver', ['invoice', 'cancel']]);
  });

  it('says that its bill comes first when it cannot be cancelled, to whoever could do it', () => {
    const billed = order({ invoices: [{ status: 'ISSUED' }] });
    expect(cancelHint(billed, person())).toMatch(/void its bill first/);
    for (const more of [{ invoices: [{ status: 'VOID' }] }, { invoices: undefined }, { ...billed, status: 'FULFILLED' }, { ...billed, items: [{ id: 'l1', quantity: 2, shippedQty: 1 }] }]) expect([more, cancelHint(order(more), person())]).toEqual([more, null]);
    expect([cancelHint(billed, withRights('shop:read')), cancelHint(billed, person({ isReadOnly: true }))]).toEqual([null, null]);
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
  const bill = (more: Partial<InvoiceFacts> = {}): InvoiceFacts => ({ id: 'i1', invoiceNumber: 'INV-1', status: 'ISSUED', balance: 100, paidValue: 0, customer: { email: 'a@b.in' }, ...more });
  const offered = (more?: Partial<InvoiceFacts>, now?: ActionContext) => offer(INVOICE_ACTIONS, bill(more), now);
  const einvoice = (status: string) => ({ status, errorMessage: null });

  it('is paid first of all while something is open', () => {
    expect(offered()).toEqual(['receive-payment', ['email', 'ask-for-payment', 'print-receipt', 'return-goods', 'give-credit', 'make-eway-bill', 'void']]);
    expect(offered({ status: 'PAID', balance: 0, paidValue: 100 })).toEqual([null, ['email', 'print-receipt', 'return-goods', 'give-credit', 'make-eway-bill']]);
  });

  it('is emailed only to an address, and nothing is done with a void one', () => {
    expect(offered({ customer: { email: ' ' } })[1]).not.toContain('email');
    expect(offered({ status: 'VOID' })).toEqual([null, []]);
  });

  it('says before the email that its number from the portal is not there', () => {
    const ask = INVOICE_ACTIONS.find(({ id }) => id === 'email')?.step?.ask;
    expect(ask?.(bill())).toMatchObject({ title: 'Email INV-1?', message: 'It goes to a@b.in with its PDF.' });
    expect(ask?.(bill({ einvoice: einvoice('PENDING') })).message).toMatch(/not given this bill its number yet.*It goes to a@b\.in/);
  });

  it('can still be printed when the plan has ended, and nothing else', () => {
    expect(offered({}, person({ isReadOnly: true }))).toEqual([null, ['print-receipt']]);
  });

  it('is voided only as the server takes it: nothing paid, credited, on the road or at the portal', () => {
    for (const more of [
      { status: 'PARTIALLY_PAID', paidValue: 40 }, { creditedValue: 10 }, { creditNotes: [{ status: 'ISSUED' }] }, { ewayBills: [{ status: 'GENERATED' }] }, { einvoice: einvoice('GENERATED') },
    ]) expect([more, offered(more)[1].includes('void')]).toEqual([more, false]);
    for (const more of [{ creditNotes: [{ status: 'VOID' }] }, { ewayBills: [{ status: 'DRAFT' }, { status: 'CANCELLED' }] }, { einvoice: einvoice('PENDING') }, { einvoice: einvoice('FAILED') }]) {
      expect([more, offered(more)[1].includes('void'), voidHint(bill(more), person())]).toEqual([more, true, null]);
    }
    expect(offered({}, withRights('shop:read'))).toEqual([null, ['print-receipt']]);
  });

  it('says what comes first when it cannot be voided, to whoever could do it', () => {
    expect(voidHint(bill({ status: 'PAID', paidValue: 100, balance: 0 }), person())).toMatch(/Give credit/);
    expect(voidHint(bill({ creditedValue: 10 }), person())).toMatch(/Give credit/);
    expect(voidHint(bill({ ewayBills: [{ status: 'GENERATED' }] }), person())).toMatch(/e-way bill first/);
    expect(voidHint(bill({ einvoice: einvoice('GENERATED') }), person())).toMatch(/e-invoice on the website/);
    const paid = bill({ status: 'PAID', paidValue: 100 });
    expect([voidHint(paid, withRights('shop:read')), voidHint(paid, person({ isReadOnly: true })), voidHint(bill({ status: 'VOID' }), person())]).toEqual([null, null, null]);
  });

  it('is asked for again at the portal only when it was refused, by whoever may', () => {
    const refused = bill({ einvoice: einvoice('FAILED') });
    expect([canAskPortal(refused, person()), canAskPortal(refused, withRights('compliance:write'))]).toEqual([true, true]);
    for (const status of ['PENDING', 'GENERATED', 'CANCELLED']) expect(canAskPortal(bill({ einvoice: einvoice(status) }), person())).toBe(false);
    expect([canAskPortal(bill(), person()), canAskPortal({ ...refused, status: 'VOID' }, person()), canAskPortal(refused, withRights('shop:write')), canAskPortal(refused, person({ off: ['compliance'] })), canAskPortal(refused, person({ isReadOnly: true }))]).toEqual([false, false, false, false, false]);
    expect([ASK_PORTAL.stands?.(refused), ASK_PORTAL.stands?.(bill({ einvoice: einvoice('PENDING') })), ASK_PORTAL.stands?.(null)]).toEqual(['open', 'done', 'open']);
    // It can be refused again, and then the next time needs a key of its own.
    expect(ASK_PORTAL.isRepeatable).toBe(true);
  });

  it('was voided by oneself only with the same reason and the same person', () => {
    const gone = bill({ status: 'VOID', voidReason: 'Wrong customer', voidedById: 'me' });
    expect([voidedAs('Wrong customer', 'me')(gone), voidedAs('Typed twice', 'me')(gone), voidedAs('Wrong customer', 'asha')(gone)]).toEqual(['done', 'other', 'other']);
    expect([voidedAs('Wrong customer', 'me')(bill()), voidedAs('Wrong customer', 'me')(null)]).toEqual(['open', 'open']);
  });
});

describe('an e-way bill', () => {
  const portal = { enabled: true, abilities: ['generate', 'cancel', 'vehicle'] };
  const bill = (more: Partial<EwayBillFacts>): EwayBillFacts => ({ id: 'e1', documentNumber: 'INV-1', status: 'DRAFT', provider: null, generatedAt: null, portal, ...more });
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString();

  it('follows what the portal can do, and for how long', () => {
    expect(offer(EWAY_BILL_ACTIONS, bill({}))).toEqual(['generate', ['record-number', 'change-transport', 'cancel']]);
    expect(offer(EWAY_BILL_ACTIONS, bill({ portal: null }))).toEqual(['record-number', ['change-transport', 'cancel']]);
    expect(offer(EWAY_BILL_ACTIONS, bill({ status: 'GENERATED', provider: 'NIC', generatedAt: hoursAgo(1) }))).toEqual([null, ['change-vehicle', 'cancel']]);
    expect(offer(EWAY_BILL_ACTIONS, bill({ status: 'GENERATED', provider: 'NIC', generatedAt: hoursAgo(25) }))).toEqual([null, ['change-vehicle']]);
    expect(offer(EWAY_BILL_ACTIONS, bill({ status: 'GENERATED', generatedAt: hoursAgo(99) }))).toEqual([null, ['cancel']]);
    expect(offer(EWAY_BILL_ACTIONS, bill({ status: 'GENERATED', provider: 'NIC', generatedAt: hoursAgo(30), validUpto: hoursAgo(1) }))).toEqual([null, []]);
  });

  it('says what is left to do on the page of the portal', () => {
    const live = { status: 'GENERATED', provider: 'NIC', generatedAt: hoursAgo(1), validUpto: hoursAgo(-20) };
    expect(ewayHint(bill(live), person())).toBeNull();
    expect(ewayHint(bill({ ...live, portal: null }), person())).toMatch(/Change the vehicle on ewaybillgst.*Cancel it on ewaybillgst/);
    expect(ewayHint(bill({ ...live, generatedAt: hoursAgo(25) }), person())).toBe('The portal cancels an e-way bill only within 24 hours of generating it.');
    expect(ewayHint(bill({ ...live, generatedAt: hoursAgo(40), validUpto: hoursAgo(1) }), person())).toMatch(/past its validity/);
    expect([ewayHint(bill({}), person()), ewayHint(bill({ ...live, provider: null, portal: null }), person()), ewayHint(bill({ ...live, portal: null }), withRights('shop:read'))]).toEqual([null, null, null]);
  });

  it('has one’s own number only when that one stands on it', () => {
    const typed = bill({ status: 'GENERATED', ewayBillNumber: '331009876543' });
    expect([recordedAs('3310 0987 6543')(typed), recordedAs('331009876544')(typed), recordedAs('331009876543')(bill({ ewayBillNumber: 'DRFT-1' })), recordedAs('331009876543')(bill({ status: 'CANCELLED' })), recordedAs('331009876543')(null)]).toEqual(['done', 'other', 'open', 'open', 'open']);
    const generated = EWAY_BILL_ACTIONS.find(({ id }) => id === 'generate')?.step?.stands;
    expect([generated?.(bill({ status: 'GENERATED', provider: 'NIC' })), generated?.(typed), generated?.(bill({}))]).toEqual(['done', 'other', 'open']);
  });

  it('was cancelled by oneself only with the same words', () => {
    const gone = (cancelReason: string) => bill({ status: 'CANCELLED', cancelReason });
    expect([cancelledAs('Typed twice')(gone('Typed twice')), cancelledAs('Typed twice')(gone('Duplicate: Typed twice')), cancelledAs('Typed twice')(gone('Wrong address'))]).toEqual(['done', 'done', 'other']);
    expect([cancelledAs('Typed twice')(bill({ status: 'GENERATED' })), cancelledAs('Typed twice')(null)]).toEqual(['open', 'open']);
  });

  it('has moved once the new vehicle stands on it', () => {
    const moving = bill({ status: 'GENERATED', provider: 'NIC', vehicleNumber: 'TN01AB1234' });
    expect([movedTo('tn01 ab1234')(moving), movedTo('KA01AB1234')(moving), movedTo('KA01AB1234')(null)]).toEqual(['done', 'open', 'open']);
  });
});

describe('a purchase order', () => {
  const po = (status: string, lifecycleStatus = status, more: object = {}) => ({ id: 'p1', poNumber: 'PO-1', status, lifecycleStatus, ...more });

  it('needs both rights to be confirmed, and is emailed and received once it is', () => {
    expect(offer(PURCHASE_ORDER_ACTIONS, po('DRAFT'))).toEqual(['confirm', ['change', 'cancel']]);
    expect(offer(PURCHASE_ORDER_ACTIONS, po('DRAFT'), withRights('purchase_order:create'))).toEqual(['change', ['cancel']]);
    expect(offer(PURCHASE_ORDER_ACTIONS, po('DRAFT'), person({ serverCan: () => false }))).toEqual(['confirm', ['cancel']]);
    expect(offer(PURCHASE_ORDER_ACTIONS, po('CONFIRMED', 'PARTIALLY_RECEIVED'))).toEqual(['receive', ['email']]);
    expect(offer(PURCHASE_ORDER_ACTIONS, po('CONFIRMED', 'FULLY_RECEIVED'))).toEqual([null, ['email']]);
    expect(offer(PURCHASE_ORDER_ACTIONS, po('CONFIRMED', 'PARTIALLY_RECEIVED'), person({ off: ['goods-receipts'] }))).toEqual([null, ['email']]);
  });

  it('is cancelled until goods have come, and then it has gone out already', () => {
    expect(offer(PURCHASE_ORDER_ACTIONS, po('CONFIRMED'))).toEqual(['receive', ['email', 'cancel']]);
    expect(offer(PURCHASE_ORDER_ACTIONS, po('CANCELLED'))).toEqual([null, []]);
    expect([isCommitted(po('DRAFT')), isCommitted(po('CONFIRMED'))]).toEqual([false, true]);
  });

  it('is changed on the website when it was made from a quote or a contract', () => {
    for (const more of [{ rfqId: 'q1' }, { contractId: 'c1' }]) {
      expect(offer(PURCHASE_ORDER_ACTIONS, po('DRAFT', 'DRAFT', more))).toEqual(['confirm', ['cancel']]);
      expect(changeHint(po('DRAFT', 'DRAFT', more))).toMatch(/website/);
      expect(changeHint(po('CONFIRMED', 'CONFIRMED', more))).toBeNull();
    }
    expect(changeHint(po('DRAFT'))).toBeNull();
  });

  it('is changed here when each line says which one of the quote request it is for', () => {
    const quoted = (...rfqItemIds: (string | null)[]) => po('DRAFT', 'DRAFT', { rfqId: 'q1', items: rfqItemIds.map((rfqItemId) => ({ rfqItemId })) });
    expect(offer(PURCHASE_ORDER_ACTIONS, quoted('a', 'b'))).toEqual(['confirm', ['change', 'cancel']]);
    expect([changeHint(quoted('a', 'b')), changeHint(quoted('a', null))]).toEqual([null, expect.stringMatching(/supplier quote.*website/)]);
    expect(changeHint({ ...quoted('a'), contractId: 'c1' })).toMatch(/contract.*website/);
  });
});

describe('a quote', () => {
  const quote = (status: string, sendBy?: 'email' | 'none') => ({ id: 'q1', quoteNumber: 'Q-1', status, sendBy });
  const older = person({ serverCan: () => false });

  it('is sent where something reaches the customer, and else agreed face to face', () => {
    expect(offer(QUOTATION_ACTIONS, quote('DRAFT', 'email'))).toEqual(['send', ['change', 'agree-in-person', 'delete']]);
    expect(offer(QUOTATION_ACTIONS, quote('DRAFT', 'none'))).toEqual(['agree-in-person', ['change', 'delete']]);
    expect(offer(QUOTATION_ACTIONS, quote('SENT', 'email'))).toEqual(['convert', ['agree', 'cancel']]);
    expect(offer(QUOTATION_ACTIONS, quote('CONVERTED', 'email'))).toEqual([null, []]);
    expect([quote('DRAFT'), quote('USER_REQUESTED', 'none'), quote('DRAFT', 'email'), quote('SENT', 'none')].map(isUnreachable)).toEqual([true, true, false, false]);
  });

  it('that the customer wants cheaper is changed and sent in one go', () => {
    expect(offer(QUOTATION_ACTIONS, quote('USER_REQUESTED', 'email'))).toEqual(['reprice', ['resend', 'cancel']]);
    expect(offer(QUOTATION_ACTIONS, quote('USER_REQUESTED', 'none'))).toEqual([null, ['change', 'cancel']]);
  });

  it('is not changed with an older server', () => {
    expect(offer(QUOTATION_ACTIONS, quote('DRAFT', 'email'), older)).toEqual(['send', ['agree-in-person', 'delete']]);
    expect(offer(QUOTATION_ACTIONS, quote('USER_REQUESTED', 'email'), older)).toEqual(['resend', ['cancel']]);
  });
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

  it('has drafts that can be changed and taken away, and none of it once they are posted', () => {
    const issue = { id: 'x', giNumber: 'GI-1', status: 'DRAFT' };
    const report = { id: 'x', damageNumber: 'D-1', status: 'DRAFT', damagedQuantity: 1 };
    const transfer = { id: 'x', transferNumber: 'ST-1', status: 'DRAFT' };
    expect(offer(GOODS_ISSUE_ACTIONS, issue, withRights('goods_issue:create'))).toEqual(['post', ['change', 'delete']]);
    expect(offer(DAMAGE_REPORT_ACTIONS, report, withRights('damage:create'))).toEqual(['post', ['change', 'delete']]);
    // A transfer is deleted and made again.
    expect(offer(STOCK_TRANSFER_ACTIONS, transfer, withRights('stock_transfer:create'))).toEqual(['post', ['delete']]);
    for (const now of [withRights('goods_issue:read', 'damage:read', 'stock_transfer:read'), person({ isReadOnly: true })]) {
      expect([offer(GOODS_ISSUE_ACTIONS, issue, now), offer(DAMAGE_REPORT_ACTIONS, report, now), offer(STOCK_TRANSFER_ACTIONS, transfer, now)]).toEqual([[null, []], [null, []], [null, []]]);
    }
    for (const now of [offer(GOODS_ISSUE_ACTIONS, { ...issue, status: 'POSTED' }), offer(DAMAGE_REPORT_ACTIONS, { ...report, status: 'POSTED' }), offer(STOCK_TRANSFER_ACTIONS, { ...transfer, status: 'POSTED' })]) expect(now).toEqual([null, []]);
    expect([issueIsOver(issue), issueIsOver({ ...issue, status: 'POSTED' }), damageIsOver(report), damageIsOver({ ...report, status: 'POSTED' })]).toEqual([null, 'GI-1 is posted, so it can’t be changed.', null, 'D-1 is posted, so it can’t be changed.']);
  });

  it('keeps the drafts of reports and transfers with a server that cannot delete them', () => {
    const older = person({ serverCan: (name) => name !== 'delete-stock-drafts' });
    expect(offer(DAMAGE_REPORT_ACTIONS, { id: 'x', damageNumber: 'D-1', status: 'DRAFT', damagedQuantity: 1 }, older)).toEqual(['post', ['change']]);
    expect(offer(STOCK_TRANSFER_ACTIONS, { id: 'x', transferNumber: 'ST-1', status: 'DRAFT' }, older)).toEqual(['post', []]);
    expect(offer(GOODS_ISSUE_ACTIONS, { id: 'x', giNumber: 'GI-1', status: 'DRAFT' }, older)).toEqual(['post', ['change', 'delete']]);
  });

  it('says what becomes of the request that a transfer was made from, and is done once the draft is gone', () => {
    const transfer = { id: 'x', transferNumber: 'ST-1', status: 'DRAFT' };
    const step = STOCK_TRANSFER_ACTIONS.find(({ id }) => id === 'delete')?.step;
    expect([step?.ask?.(transfer).message, step?.ask?.({ ...transfer, materialRequestId: 'm1' }).message]).toEqual([expect.not.stringMatching(/request/), expect.stringMatching(/request it was made from is open again/)]);
    expect([step?.stands?.(null), step?.stands?.(transfer), step?.isLast]).toEqual(['done', 'open', true]);
  });

  it('is billed and sent back from a receipt that is posted', () => {
    const receipt = { id: 'g1', grNumber: 'GR-118', status: 'POSTED' };
    expect(offer(GOODS_RECEIPT_ACTIONS, receipt)).toEqual(['make-bill', ['return-to-supplier', 'print-labels']]);
    expect(offer(GOODS_RECEIPT_ACTIONS, { ...receipt, supplierBills: [{}] })).toEqual([null, ['return-to-supplier', 'print-labels']]);
    // Labels save nothing, so they can be printed for as long as the app can be opened.
    expect(offer(GOODS_RECEIPT_ACTIONS, receipt, person({ isReadOnly: true }))).toEqual([null, ['print-labels']]);
    expect(offer(GOODS_RECEIPT_ACTIONS, receipt, person({ off: ['barcode-print'] }))).toEqual(['make-bill', ['return-to-supplier']]);
    expect(GOODS_RECEIPT_ACTIONS[0].step?.ask?.({ ...receipt, status: 'DRAFT' })).toMatchObject({ title: 'Post receipt GR-118?', message: 'Stock goes up.' });
  });

  it('is changed or deleted as a draft by whoever receives goods, and not once it is posted or billed', () => {
    const draft = { id: 'g1', grNumber: 'GR-118', status: 'DRAFT' };
    expect(offer(GOODS_RECEIPT_ACTIONS, draft)).toEqual(['post', ['change', 'delete']]);
    expect(offer(GOODS_RECEIPT_ACTIONS, draft, withRights('goods_receipt:create'))).toEqual(['post', ['change', 'delete']]);
    expect(offer(GOODS_RECEIPT_ACTIONS, draft, withRights('goods_receipt:read', 'shop:write'))).toEqual([null, []]);
    expect(offer(GOODS_RECEIPT_ACTIONS, draft, person({ isReadOnly: true }))).toEqual([null, []]);
    expect(offer(GOODS_RECEIPT_ACTIONS, { ...draft, supplierBills: [{}] })).toEqual(['post', []]);
    for (const id of ['change', 'delete'] as const) expect(appliesTo(GOODS_RECEIPT_ACTIONS, id, { ...draft, status: 'POSTED' })).toBe(false);
    const gone = GOODS_RECEIPT_ACTIONS.find(({ id }) => id === 'delete')?.step;
    expect([gone?.stands?.(null), gone?.stands?.(draft), gone?.isLast]).toEqual(['done', 'open', true]);
    expect([receiptIsOver(draft), receiptIsOver({ ...draft, status: 'POSTED' })]).toEqual([null, 'GR-118 is posted, so it can’t be changed. Send goods back with a supplier return.']);
  });

  it('is counted by one and approved by another', () => {
    const count = (status: string, approvalAssigneeId: string, startedById = 'ravi') => ({ id: 's1', sessionNumber: 'SC-1', status, approvalAssigneeId, startedById, assignedCounterIds: [startedById] });
    expect(offer(STOCK_COUNT_ACTIONS, count('COUNTING', 'asha'))).toEqual(['submit', ['cancel']]);
    expect(offer(STOCK_COUNT_ACTIONS, count('COUNTING', 'me'))).toEqual([null, ['cancel']]);
    // Nobody has started it: there is nothing in it but zeros.
    expect(offer(STOCK_COUNT_ACTIONS, count('DRAFT', 'asha'))).toEqual([null, ['cancel']]);
    expect(offer(STOCK_COUNT_ACTIONS, count('PENDING_APPROVAL', 'me'))).toEqual(['approve', ['send-back', 'cancel']]);
    expect(offer(STOCK_COUNT_ACTIONS, count('PENDING_APPROVAL', 'asha'))).toEqual([null, ['cancel']]);
    // Only who is on the count, or a manager, can cancel it.
    expect(offer(STOCK_COUNT_ACTIONS, count('COUNTING', 'asha', 'me'), withRights('stock_count:write'))).toEqual(['submit', ['cancel']]);
    expect(offer(STOCK_COUNT_ACTIONS, count('COUNTING', 'asha'), withRights('stock_count:write'))).toEqual(['submit', []]);
  });

  it('is started once, without what another count holds, or with what was moved into it', () => {
    const clash = { productId: 'p1', productCode: 'PEN-1', description: 'Pen', sessionId: 's0', sessionNumber: 'SC-9', counted: false };
    const one = (more: object = {}) => ({ ...toStocktake({ id: 's1', sessionNumber: 'SC-1' }), ...more });
    expect(['DRAFT', 'COUNTING', 'CANCELLED'].map((status) => startStep(0).stands?.(one({ status })))).toEqual(['open', 'done', 'open']);
    expect([startStep(0).ask, startStep(2).ask?.(one()).title]).toEqual([undefined, 'Leave out 2 products?']);
    expect([one({ clashes: [clash] }), one({ clashes: [{ ...clash, counted: true }] }), one()].map((count) => takeOverStep.stands?.(count))).toEqual(['open', 'done', 'done']);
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
    expect(offer(DELIVERY_NOTE_ACTIONS, { ...note, status: 'POSTED', ewayBills: [{ status: 'CANCELLED' }, { status: 'DRAFT' }] })).toEqual(['invoice', []]);
    expect(offer(DELIVERY_NOTE_ACTIONS, { ...note, ewayBills: [{ status: 'CANCELLED' }] })).toEqual(['post', ['make-eway-bill', 'cancel']]);
  });

  it('a request is ordered while something of it is still to buy', () => {
    const request = { id: 'm1', requestNumber: 'MR-1', status: 'APPROVED', purpose: 'PURCHASE', items: [{ quantity: '5', orderedQuantity: '2' }] };
    expect(offer(MATERIAL_REQUEST_ACTIONS, request)).toEqual(['order', ['cancel']]);
    expect(offer(MATERIAL_REQUEST_ACTIONS, { ...request, items: [{ quantity: 5, orderedQuantity: 5 }] })).toEqual([null, ['cancel']]);
    expect(offer(MATERIAL_REQUEST_ACTIONS, { ...request, status: 'PENDING_APPROVAL' })).toEqual([null, []]);
    expect([requestHint(request), requestHint({ ...request, status: 'PENDING_APPROVAL' }), requestHint({ ...request, purpose: 'TRANSFER' })]).toEqual([null, expect.stringMatching(/approver/), null]);
  });

  it('a request that a colleague sent to somebody else, or ordered elsewhere, is not one’s own doing', () => {
    const request = { id: 'm1', requestNumber: 'MR-1', status: 'PENDING_APPROVAL', purpose: 'PURCHASE', approvalAssigneeId: 'asha' };
    expect([sentTo('asha')(request), sentTo('ravi')(request), sentTo('asha')({ ...request, status: 'REJECTED' }), sentTo('asha')(null)]).toEqual(['done', 'other', 'open', 'open']);
    const ordered = { ...request, status: 'ORDERED', purchaseOrders: [{ id: 'old', supplier: 'Kumar' }, { id: 'new', supplier: 'Sri Traders' }] };
    expect(newOrderOf(ordered, ['old'])?.id).toBe('new');
    expect([orderedFrom('Sri Traders ', ['old'])(ordered), orderedFrom('Kumar', ['old'])(ordered), orderedFrom('Kumar', ['old', 'new'])(ordered), orderedFrom('Kumar', [])({ ...request, status: 'APPROVED' })]).toEqual(['done', 'other', 'other', 'open']);
  });

  it('a request to move goods becomes a transfer, for whoever may move stock and where that is switched on', () => {
    const request = { id: 'm1', requestNumber: 'MR-1', status: 'APPROVED', purpose: 'TRANSFER', items: [{ quantity: 5, orderedQuantity: 2 }] };
    expect(offer(MATERIAL_REQUEST_ACTIONS, request)).toEqual(['move', ['cancel']]);
    expect(offer(MATERIAL_REQUEST_ACTIONS, request, person({ off: ['stock-transfers'] }))).toEqual([null, ['cancel']]);
    expect(offer(MATERIAL_REQUEST_ACTIONS, request, withRights('material_request:write'))).toEqual([null, ['cancel']]);
    expect(offer(MATERIAL_REQUEST_ACTIONS, { ...request, items: [{ quantity: 5, orderedQuantity: '5' }] })).toEqual([null, ['cancel']]);
    const moved = { ...request, status: 'ORDERED', transfers: [{ id: 'old', fromShop: { shopName: 'Town' } }, { id: 'new', fromShop: { shopName: 'Main shop' } }] };
    expect(newTransferOf(moved, ['old'])?.id).toBe('new');
    expect([movedFrom('Main shop', ['old'])(moved), movedFrom('Town', ['old'])(moved), movedFrom('Town', ['old', 'new'])(moved), movedFrom('Town', [])(request), movedFrom('Town', [])(null)]).toEqual(['done', 'other', 'other', 'open', 'open']);
  });

  it('a request is changed as a draft and once it was sent back, and not while somebody decides about it', () => {
    const request = { id: 'm1', requestNumber: 'MR-1', status: 'DRAFT', purpose: 'PURCHASE' };
    expect(['DRAFT', 'REJECTED', 'PENDING_APPROVAL', 'APPROVED', 'ORDERED', 'CANCELLED'].map((status) => requestIsOver({ ...request, status }) === null)).toEqual([true, true, false, false, false, false]);
    expect(requestIsOver({ ...request, status: 'PENDING_APPROVAL' })).toBe('MR-1 can’t be changed any more: waiting for approval.');
  });

  it('a supplier bill is paid while something is owed, and voided before', () => {
    const bill = { id: 'b1', billNumber: 'SB-1', status: 'ISSUED', toPay: 10, paidValue: 0, debitedValue: 0 };
    expect(offer(SUPPLIER_BILL_ACTIONS, bill)).toEqual(['pay', ['void']]);
    expect(offer(SUPPLIER_BILL_ACTIONS, { ...bill, status: 'PARTIALLY_PAID', paidValue: 5 })).toEqual(['pay', []]);
    expect(offer(SUPPLIER_BILL_ACTIONS, { ...bill, status: 'PAID', toPay: 0, paidValue: 10 })).toEqual([null, []]);
    expect(offer(SUPPLIER_BILL_ACTIONS, { ...bill, debitedValue: 3 })).toEqual(['pay', []]);
    // An older server would write the reason over the remarks of the bill.
    expect(offer(SUPPLIER_BILL_ACTIONS, bill, person({ serverCan: () => false }))).toEqual(['pay', []]);
  });

  it('a supplier bill that cannot be voided says what comes first, to whoever could do it', () => {
    const paid = { id: 'b1', billNumber: 'SB-1', status: 'PAID', toPay: 0, paidValue: 10, debitedValue: 0 };
    expect(supplierBillHint(paid, person())).toMatch(/reverse its payment/);
    expect(supplierBillHint({ ...paid, status: 'ISSUED', paidValue: 0, debitedValue: 3 }, person())).toMatch(/went back/);
    expect([supplierBillHint({ ...paid, status: 'ISSUED', paidValue: 0 }, person()), supplierBillHint({ ...paid, status: 'VOID' }, person()), supplierBillHint(paid, withRights()), supplierBillHint(paid, person({ isReadOnly: true }))]).toEqual([null, null, null, null]);
  });

  it('a customer is billed, ordered for and quoted to while in use', () => {
    const customer = { id: 'c1', isActive: true };
    expect(offer(CUSTOMER_ACTIONS, customer)).toEqual(['new-invoice', ['new-order', 'new-quote', 'edit']]);
    expect(offer(CUSTOMER_ACTIONS, { ...customer, isActive: false })).toEqual([null, ['edit']]);
    expect(offer(CUSTOMER_ACTIONS, customer, person({ off: ['quotations'] }))).toEqual(['new-invoice', ['new-order', 'edit']]);
    expect(offer(CUSTOMER_ACTIONS, customer, withRights('billing:write'))).toEqual(['new-invoice', []]);
  });

  it('a supplier is ordered from and billed while in use', () => {
    const supplier = { id: 's1', supplierCode: 'S-1', isActive: true };
    expect(offer(SUPPLIER_ACTIONS, supplier)).toEqual(['new-order', ['new-bill', 'edit']]);
    expect(offer(SUPPLIER_ACTIONS, { ...supplier, isActive: false })).toEqual([null, ['edit']]);
    // An order to this one names the seller, which is chosen in the form.
    expect(offer(SUPPLIER_ACTIONS, { ...supplier, supplierCode: 'ONE-TIME' })).toEqual(['new-bill', ['edit']]);
    expect(offer(SUPPLIER_ACTIONS, supplier, person({ off: ['purchase-orders', 'supplier-bills'] }))).toEqual([null, ['edit']]);
  });
});

describe('a payment', () => {
  const payment = (more: Partial<PaymentFacts> = {}): PaymentFacts => ({
    id: 'p1', number: 'RCPT-12', party: { email: 'a@anand.in' }, bill: { status: 'PAID' }, paymentEntryId: null, isCounterSale: false, reversedAt: null, reversedById: null, reversalReason: null, ...more,
  });
  const reversed = payment({ reversedAt: '2027-01-02T05:00:00Z', reversedById: 'me', reversalReason: 'Entered twice' });

  it('of a customer is taken back by whoever keeps the books, and by nobody else', () => {
    expect(offer(PAYMENT_ACTIONS, payment())).toEqual([null, ['email', 'reverse']]);
    expect(offer(PAYMENT_ACTIONS, payment(), withRights('billing:write'))).toEqual([null, ['email', 'reverse']]);
    expect(offer(PAYMENT_ACTIONS, payment(), withRights('shop:write'))).toEqual([null, ['email']]);
    // An older server cannot do it.
    expect(offer(PAYMENT_ACTIONS, payment(), person({ serverCan: () => false }))).toEqual([null, ['email']]);
    expect(offer(PAYMENT_ACTIONS, payment(), person({ isReadOnly: true }))).toEqual([null, []]);
  });

  it('to a supplier is taken back by both sides, also with an older server', () => {
    expect(offer(SUPPLIER_PAYMENT_ACTIONS, payment(), person({ serverCan: () => false }))).toEqual([null, ['email', 'reverse']]);
    expect(offer(SUPPLIER_PAYMENT_ACTIONS, payment(), withRights('shop:write'))).toEqual([null, ['email', 'reverse']]);
    expect(offer(SUPPLIER_PAYMENT_ACTIONS, payment(), withRights('shop:read'))).toEqual([null, []]);
  });

  it('is emailed only to an address, and one that was taken back not at all', () => {
    expect(offer(PAYMENT_ACTIONS, payment({ party: { email: ' ' } }))).toEqual([null, ['reverse']]);
    for (const actions of [PAYMENT_ACTIONS, SUPPLIER_PAYMENT_ACTIONS]) expect(offer(actions, reversed)).toEqual([null, []]);
  });

  it('that cannot be taken back here says what to do instead, to whoever could do it', () => {
    for (const [more, said] of [[{ paymentEntryId: 'e1' }, /payment entry/], [{ isCounterSale: true }, /return/], [{ bill: { status: 'VOID' } }, /void/]] as const) {
      expect(offer(PAYMENT_ACTIONS, payment(more))[1]).not.toContain('reverse');
      expect(receiptHint(payment(more), person())).toMatch(said);
    }
    expect(supplierPaymentHint(payment({ paymentEntryId: 'e1' }), person())).toMatch(/website/);
    const made = payment({ paymentEntryId: 'e1' });
    expect([receiptHint(payment(), person()), receiptHint(reversed, person()), receiptHint(made, withRights('shop:write')), receiptHint(made, person({ serverCan: () => false })), supplierPaymentHint(made, person({ isReadOnly: true }))]).toEqual([null, null, null, null, null]);
  });

  it('was taken back by oneself only with the same reason and the same person', () => {
    expect(reversedAs('Entered twice', 'me')(reversed)).toBe('done');
    expect([reversedAs('Wrong bill', 'me')(reversed), reversedAs('Entered twice', 'asha')(reversed)]).toEqual(['other', 'other']);
    expect([reversedAs('Entered twice', 'me')(payment()), reversedAs('Entered twice', 'me')(null)]).toEqual(['open', 'open']);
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

  it('at the start of a shift is one’s own only with the same cash and the same person', () => {
    const till = (shift: { openedById: string; openingCash: string } | null) => ({ id: 't', shift });
    expect(openedAs(500, 'me')(till({ openedById: 'me', openingCash: '500.00' }))).toBe('done');
    expect(openedAs(500, 'me')(till({ openedById: 'me', openingCash: '0.00' }))).toBe('other');
    expect(openedAs(500, 'me')(till({ openedById: 'asha', openingCash: '500.00' }))).toBe('other');
    expect([openedAs(500, 'me')(till(null)), openedAs(500, 'me')(null)]).toEqual(['open', 'open']);
  });

  it('at the start of a day stands for everybody, but says so when it is another amount', () => {
    const shop = (openingCash: string | null) => ({ id: 's', day: openingCash === null ? null : { openingCash } });
    expect([startedAs(500)(shop('500.00')), startedAs(null)(shop('730.00'))]).toEqual(['done', 'done']);
    expect(startedAs(500)(shop('730.00'))).toBe('other');
    expect([startedAs(null)(shop(null)), startedAs(500)(null)]).toEqual(['open', 'open']);
  });

  it('is approved by an owner or admin who did not count it, and sent in once every shift is closed', () => {
    expect(offer(STORE_DAY_ACTIONS, day({ submittedById: 'asha' }))).toEqual(['approve', ['send-back']]);
    expect(offer(STORE_DAY_ACTIONS, day({}))).toEqual([null, []]);
    expect(offer(STORE_DAY_ACTIONS, day({ submittedById: 'asha' }), person({ me: { id: 'me', role: 'SALES' } }))).toEqual([null, []]);
    expect(offer(STORE_DAY_ACTIONS, day({ status: 'DRAFT', shifts: [{ status: 'OPEN' }] }))).toEqual([null, []]);
    expect(offer(STORE_DAY_ACTIONS, day({ status: 'DRAFT', shifts: [{ status: 'CLOSED' }] }))).toEqual(['submit', []]);
  });

  it('names what goes into the books before the day is completed', () => {
    const ask = STORE_DAY_ACTIONS.find(({ id }) => id === 'complete')?.step?.ask;
    expect(['-5.00', '5', '0.00'].map((variance) => ask?.(day({ variance })).message)).toEqual([
      'The day is closed, and the cash short ₹5.00 goes into the books.', 'The day is closed, and the cash over ₹5.00 goes into the books.', 'The day is closed.',
    ]);
  });
});

describe('a request for approval', () => {
  const request = (more: Partial<ApprovalFacts> = {}): ApprovalFacts => ({ id: 'a', approvalType: 'PURCHASE_ORDER', referenceId: 'po-1', status: 'PENDING', assignedTo: 'me', documentNumber: 'PO-7', amount: 500, ...more });

  it('is decided by the one who was asked, while it waits', () => {
    expect(offer(APPROVAL_ACTIONS, request())).toEqual(['approve', ['reject']]);
    expect(offer(APPROVAL_ACTIONS, request({ assignedTo: 'asha' }))).toEqual([null, []]);
    expect(offer(APPROVAL_ACTIONS, request({ status: 'APPROVED' }))).toEqual([null, []]);
    expect(offer(APPROVAL_ACTIONS, request(), person({ isReadOnly: true }))).toEqual([null, []]);
  });

  it('about a stock count is approved on the page of the count', () => {
    expect(offer(APPROVAL_ACTIONS, request({ approvalType: 'INVENTORY_ADJUSTMENT' }))).toEqual(['review-count', ['reject']]);
  });

  it('was decided by oneself only the same way, by the same person and for the same reason', () => {
    const rejected = request({ status: 'REJECTED', rejectionReason: 'Wrong supplier' });
    expect(decidedBy('me', 'APPROVED')(request({ status: 'APPROVED' }))).toBe('done');
    expect(decidedBy('me', 'REJECTED', 'Wrong supplier')(rejected)).toBe('done');
    expect([decidedBy('me', 'APPROVED')(rejected), decidedBy('me', 'REJECTED', 'Too much')(rejected), decidedBy('asha', 'REJECTED', 'Wrong supplier')(rejected)]).toEqual(['other', 'other', 'other']);
    expect([decidedBy('me', 'APPROVED')(request()), decidedBy('me', 'APPROVED')(null)]).toEqual(['open', 'open']);
  });

  it('is asked about with its number, its amount and what approving does', () => {
    expect(APPROVE.ask?.(request())).toMatchObject({ title: 'Approve PO-7 for ₹500.00?', message: undefined });
    expect(APPROVE.ask?.(request({ approvalType: 'JOURNAL_ENTRY', amount: null })).message).toMatch(/books/);
  });
});

describe('somebody who works in the company', () => {
  const ravi = (more: Partial<PersonFacts> = {}): PersonFacts => ({ id: 'ravi', name: 'Ravi', isActive: true, mayManage: true, change: 'role-or-shop', hasOtherShops: true, canSwitchOn: true, ...more });
  const nobody = { mayManage: false, change: null, hasOtherShops: false } as const;
  const stands = (id: 'switch-on' | 'switch-off') => PERSON_ACTIONS.find((action) => action.id === id)?.step?.stands;

  it('is changed or switched off, and switched on again', () => {
    expect(offer(PERSON_ACTIONS, ravi())).toEqual(['change', ['other-shops', 'switch-off']]);
    expect(offer(PERSON_ACTIONS, ravi({ isActive: false }))).toEqual(['switch-on', ['change', 'other-shops']]);
    expect(offer(PERSON_ACTIONS, ravi({ isActive: false, canSwitchOn: false, change: null, hasOtherShops: false }))).toEqual([null, []]);
    expect(offer(PERSON_ACTIONS, ravi(nobody))).toEqual([null, []]);
    expect(offer(PERSON_ACTIONS, ravi(), withRights('shop:write'))).toEqual([null, []]);
  });

  it('has a button that names what can be changed', () => {
    expect((['role-or-shop', 'role', 'shop'] as const).map((change) => actionsFor(PERSON_ACTIONS, ravi({ change }), person()).main?.label)).toEqual(['Change role or shop', 'Change role', 'Change home shop']);
  });

  it('is only switched off once the plan has ended', () => {
    expect(offer(PERSON_ACTIONS, ravi(), person({ isReadOnly: true }))).toEqual([null, ['switch-off']]);
    expect(offer(PERSON_ACTIONS, ravi({ isActive: false }), person({ isReadOnly: true }))).toEqual([null, []]);
  });

  it('stands as asked after a lost answer, or is gone', () => {
    expect([stands('switch-off')?.(ravi({ isActive: false })), stands('switch-off')?.(ravi()), stands('switch-off')?.(null)]).toEqual(['done', 'open', 'other']);
    expect([stands('switch-on')?.(ravi()), stands('switch-on')?.(ravi({ isActive: false })), stands('switch-on')?.(null)]).toEqual(['done', 'open', 'other']);
  });
});

describe('an invitation', () => {
  const invitation = (more: Partial<InvitationFacts> = {}): InvitationFacts => ({ id: 'i', email: 'anil@shop.in', role: 'SALES', mayGive: true, ...more });
  const admin = person({ me: { id: 'me', role: 'ADMIN' } });

  it('is sent again by whoever gives the role, and cancelled, but one to be an Owner only by an Owner', () => {
    expect(offer(INVITATION_ACTIONS, invitation(), admin)).toEqual(['send-again', ['cancel']]);
    expect(offer(INVITATION_ACTIONS, invitation({ role: 'ACCOUNTANT', mayGive: false }), admin)).toEqual([null, ['cancel']]);
    expect(offer(INVITATION_ACTIONS, invitation({ role: 'OWNER', mayGive: false }), admin)).toEqual([null, []]);
    expect(offer(INVITATION_ACTIONS, invitation({ role: 'OWNER' }))).toEqual(['send-again', ['cancel']]);
  });

  it('is only cancelled once the plan has ended', () => {
    expect(offer(INVITATION_ACTIONS, invitation(), person({ isReadOnly: true }))).toEqual([null, ['cancel']]);
  });

  it('that is no longer open was cancelled, unless the person has come', () => {
    const stands = INVITATION_ACTIONS.find(({ id }) => id === 'cancel')?.step?.stands;
    expect([stands?.(null), stands?.(invitation({ hasJoined: true })), stands?.(invitation())]).toEqual(['done', 'other', 'open']);
  });
});

describe('every kind', () => {
  const ALL: Record<string, readonly RecordAction<never>[]> = {
    approval: APPROVAL_ACTIONS, 'credit-note': CREDIT_NOTE_ACTIONS, customer: CUSTOMER_ACTIONS, 'customer-return': CUSTOMER_RETURN_ACTIONS, 'damage-report': DAMAGE_REPORT_ACTIONS, 'delivery-note': DELIVERY_NOTE_ACTIONS, 'eway-bill': EWAY_BILL_ACTIONS,
    'goods-issue': GOODS_ISSUE_ACTIONS, 'goods-receipt': GOODS_RECEIPT_ACTIONS, invitation: INVITATION_ACTIONS, invoice: INVOICE_ACTIONS, 'material-request': MATERIAL_REQUEST_ACTIONS, payment: PAYMENT_ACTIONS, person: PERSON_ACTIONS, 'pos-shift': POS_SHIFT_ACTIONS,
    'purchase-order': PURCHASE_ORDER_ACTIONS, 'sales-order': SALES_ORDER_ACTIONS, 'sales-quotation': QUOTATION_ACTIONS, 'stock-count': STOCK_COUNT_ACTIONS, 'stock-transfer': STOCK_TRANSFER_ACTIONS,
    'store-day': STORE_DAY_ACTIONS, supplier: SUPPLIER_ACTIONS, 'supplier-bill': SUPPLIER_BILL_ACTIONS, 'supplier-payment': SUPPLIER_PAYMENT_ACTIONS, 'supplier-return': SUPPLIER_RETURN_ACTIONS,
  };

  it('has its file, and stands in this test', () => {
    const files = filesIn('src/lib/kit/actions').map((file) => file.slice('src/lib/kit/actions/'.length, -'.ts'.length)).filter((name) => name !== 'index');
    expect(Object.keys(ALL).sort()).toEqual(files.sort());
  });

  it('has a key for each time where a step sends an email, or can come again after it was sent back', () => {
    const again = Object.entries(ALL).flatMap(([kind, actions]) => actions.filter(({ step }) => step?.isRepeatable).map(({ id }) => `${kind} ${id}`));
    expect(again.sort()).toEqual([
      'eway-bill change-vehicle', 'invoice email', 'material-request submit', 'payment email', 'person switch-off', 'person switch-on', 'purchase-order email', 'sales-quotation resend', 'sales-quotation send', 'stock-count send-back', 'stock-count submit', 'store-day send-back',
      'store-day submit', 'supplier-payment email', 'supplier-return email-again', 'supplier-return submit',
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
