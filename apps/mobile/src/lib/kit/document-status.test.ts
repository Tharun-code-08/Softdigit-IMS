import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOCUMENT_KINDS, documentStatus, isKnownStatus, statusChips, type DocumentKind } from './document-status';

const schema = readFileSync(path.resolve(__dirname, '../../../../api/prisma/schema.prisma'), 'utf8').replace(/\r/g, '');
/** The codes of an enum of the server. */
function codesOf(name: string): string[] {
  const body = new RegExp(`^enum ${name} \\{([^}]*)\\}`, 'm').exec(schema)?.[1];
  if (body === undefined) throw new Error(`The server has no enum ${name}`);
  return body.split('\n').map((line) => line.replace(/\/\/.*/, '').trim()).filter((line) => /^[A-Z][A-Z0-9_]*$/.test(line));
}

/** What the server writes into each kind. Payments have no code: they say when they were taken back. */
const ENUMS: Record<Exclude<DocumentKind, 'payment' | 'supplier-payment'>, string> = {
  approval: 'ApprovalStatus',
  'cash-expense': 'JournalEntryStatus',
  'credit-note': 'CreditNoteStatus',
  'customer-return': 'ReturnStatus',
  'damage-report': 'DocumentStatus',
  'delivery-note': 'DeliveryNoteStatus',
  'eway-bill': 'EwayBillStatus',
  'goods-issue': 'DocumentStatus',
  'goods-receipt': 'DocumentStatus',
  invoice: 'InvoiceStatus',
  'material-request': 'MaterialRequestStatus',
  'pos-shift': 'PosShiftStatus',
  'purchase-order': 'PurchaseOrderStatus',
  'sales-order': 'SalesOrderStatus',
  'sales-quotation': 'SalesQuotationStatus',
  'stock-count': 'StockCountStatus',
  'stock-transfer': 'DocumentStatus',
  'store-day': 'StoreClosingStatus',
  'supplier-bill': 'SupplierBillStatus',
  'supplier-return': 'ReturnStatus',
};

describe('how a document stands', () => {
  it('has a word for every code of the server', () => {
    expect(codesOf('SalesOrderStatus')).toContain('DRAFT');
    const missing = Object.entries(ENUMS).flatMap(([kind, name]) => codesOf(name).filter((code) => !isKnownStatus(kind as DocumentKind, code)).map((code) => `${kind}: ${code}`));
    expect(missing).toEqual([]);
  });

  it('has a line in this test for every kind', () => {
    expect([...Object.keys(ENUMS), 'payment', 'supplier-payment'].sort()).toEqual([...DOCUMENT_KINDS].sort());
  });

  it('also says how much of a purchase order has come', () => {
    const service = ['modules/purchase-orders/purchase-orders.service.ts', 'common/purchasing/order-progress.ts'].map((file) => readFileSync(path.resolve(__dirname, '../../../../api/src', file), 'utf8')).join('\n');
    const codes = ['DRAFT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CANCELLED'];
    for (const code of codes) expect([service.includes(`'${code}'`), isKnownStatus('purchase-order', code)]).toEqual([true, true]);
  });

  it('is written as on the website, the first letter large and the others small', () => {
    expect(documentStatus('supplier-bill', 'PARTIALLY_PAID').label).toBe('Partially paid');
    expect(documentStatus('sales-quotation', 'USER_REQUESTED').label).toBe('Customer request');
    expect(documentStatus('delivery-note', 'POSTED').label).toBe('Delivered');
    for (const kind of DOCUMENT_KINDS) {
      for (const { label } of statusChips(kind, ENUMS[kind as keyof typeof ENUMS] ? codesOf(ENUMS[kind as keyof typeof ENUMS]) : [])) expect(label).toMatch(/^[A-Z][a-z]+( [a-z]+|, [a-z]+)*$/);
    }
  });

  it('reads as words, in grey, when a newer server has a code that this app does not know', () => {
    expect(documentStatus('sales-order', 'ON_HOLD')).toEqual({ label: 'On hold', tone: 'default' });
    expect(documentStatus('sales-order', '').label).toBe('Unknown');
  });

  it('names the chips of a list as the badges in it', () => {
    expect(statusChips('sales-order', ['DRAFT', 'FULFILLED'])).toEqual([{ value: '', label: 'All' }, { value: 'DRAFT', label: 'Draft' }, { value: 'FULFILLED', label: 'Fulfilled' }]);
  });
});
