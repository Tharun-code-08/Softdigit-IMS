import { describe, expect, it } from 'vitest';
import { canRetry, confirmKind, draftName, openLabel, recordPdf, recordRoute, recordTitle, type TaskRecord } from './assistant-draft';

const ID = '3f2a4c1e-0000-4000-8000-000000000001';
const record = (over: Partial<TaskRecord> = {}): TaskRecord => ({ kind: 'purchase-order', id: ID, number: 'PO-00012', nextStep: null, ...over });

describe('how Approve is pressed', () => {
  it('asks for the fingerprint wherever the server says so', () => {
    expect(confirmKind({ type: 'reading.goods_issue', stepUp: true })).toBe('fingerprint');
    expect(confirmKind({ type: 'sales.create_invoice', stepUp: true })).toBe('fingerprint');
  });

  it('asks for a press and hold on stock posts and on an email to a customer, and a tap otherwise', () => {
    for (const type of ['sales.confirm_so', 'purchase.post_gr', 'inventory.post_stock_transfer', 'inventory.create_goods_issue', 'reading.goods_issue', 'reading.gi_return', 'collections.payment_request']) {
      expect(confirmKind({ type })).toBe('hold');
    }
    expect(confirmKind({ type: 'purchase.create_po' })).toBe('tap');
  });

  it('carries on only a stopped list, never a payment', () => {
    expect(canRetry({ type: 'reading.po', status: 'FAILED', list: {} })).toBe(true);
    expect(canRetry({ type: 'reading.po', status: 'WAITING_APPROVAL', list: {} })).toBe(false);
    expect(canRetry({ type: 'purchase.create_po', status: 'FAILED' })).toBe(false);
    // What was saved is not known: the server refuses to run it again.
    expect(canRetry({ type: 'reading.po', status: 'FAILED', list: {}, outcomeUnknown: true })).toBe(false);
    expect(canRetry({ type: 'payments.record_customer_payment', status: 'FAILED', list: {} })).toBe(false);
  });

  it('names a draft, whatever its type', () => {
    expect(draftName('reading.gi_return')).toBe('Unused stock return');
    expect(draftName('purchase.confirm_po')).toBe('Confirm a purchase order');
    expect(draftName('collections.payment_request')).toBe('Ask for payment');
    expect(draftName('something.new')).toBe('Draft');
    expect(draftName('constructor')).toBe('Draft');
  });
});

describe('what Done opens', () => {
  it('names the record and opens its page', () => {
    expect(recordTitle(record())).toBe('Purchase order PO-00012');
    expect(recordRoute(record())).toBe(`/purchase-orders/${ID}`);
    expect(recordRoute(record({ kind: 'damaged-stock' }))).toBe(`/damaged-stock/${ID}`);
    expect(recordRoute(record({ kind: 'sales-quotation' }))).toBe(`/quotations/${ID}`);
    expect(recordRoute(record({ kind: 'customer-return' }))).toBe(`/returns/${ID}`);
  });

  it('opens the list when there is no one record', () => {
    expect(recordRoute(record({ kind: 'product-list', id: null, number: null }))).toBe('/products');
    expect(recordRoute(record({ kind: 'goods-issue', id: null, number: null }))).toBe('/goods-issues');
    expect(recordRoute(record({ kind: 'invoice', id: null }))).toBeNull();
    expect(recordRoute(record({ kind: 'unheard-of' }))).toBeNull();
  });

  it('shares a PDF only where the server makes one', () => {
    expect(recordPdf(record({ kind: 'invoice', number: 'INV/26-27/4' }))).toEqual({ url: `/documents/invoice/${ID}/pdf`, filename: 'INV-26-27-4.pdf' });
    expect(recordPdf(record({ kind: 'product' }))).toBeNull();
    expect(recordPdf(record({ id: null }))).toBeNull();
    expect(recordPdf(record({ id: '../../etc' }))).toBeNull();
  });

  it('says the next step the server names on the button', () => {
    expect(openLabel(record())).toBe('Open');
    expect(openLabel(record({ nextStep: 'POST_TO_STOCK' }))).toBe('Open to add to stock');
    expect(openLabel(record({ nextStep: 'SHARE_PDF' }))).toBe('Open');
  });
});
