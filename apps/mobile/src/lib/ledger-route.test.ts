import { describe, expect, it } from 'vitest';
import { ledgerRoute } from './ledger-route';
import { pages } from './kit/source-files';

const ALL = { sees: () => true, can: () => true };
const NONE = { sees: () => false, can: () => false };
const line = (sourceType: string, more: { sourceId?: string; shopId?: string | null } = {}) => ({ sourceType, sourceId: 'x1', shopId: 's1', ...more });

describe('the document behind a line of the books', () => {
  it.each([
    ['PAYMENT_RECEIPT', '/payments/x1'],
    ['SUPPLIER_PAYMENT', '/supplier-payments/x1'],
    ['PAYMENT_ENTRY', '/payment-entries/x1'],
    ['JOURNAL_ENTRY', '/journal-entries/x1'],
    ['STORE_CLOSING', '/store-closing?shopId=s1&day=x1'],
  ])('%s opens %s', (kind, route) => {
    expect(ledgerRoute(line(kind), ALL)).toBe(route);
    expect(ledgerRoute(line(kind), NONE)).toBeNull();
    const section = route.split(/[/?]/)[1];
    expect(pages().some((file) => file.startsWith(`app/(app)/${section}/`))).toBe(true);
  });

  it('opens what belongs to a shop only for whoever may act there', () => {
    const shown = (boundTo: string[] | null) => ['PAYMENT_RECEIPT', 'SUPPLIER_PAYMENT', 'STORE_CLOSING', 'PAYMENT_ENTRY', 'JOURNAL_ENTRY'].filter((kind) => ledgerRoute(line(kind), ALL, boundTo) !== null);
    expect([shown(null).length, shown(['s1']).length]).toEqual([5, 5]);
    expect(shown(['s2'])).toEqual(['PAYMENT_ENTRY', 'JOURNAL_ENTRY']);
  });

  it('opens nothing for the rest, nor for what is no id', () => {
    for (const kind of ['OPENING_BALANCE', 'PAYROLL_RUN', 'CUSTOMER_REFUND', '', 'toString']) expect(ledgerRoute(line(kind), ALL)).toBeNull();
    expect(ledgerRoute(line('JOURNAL_ENTRY', { sourceId: '../settings' }), ALL)).toBeNull();
    expect(ledgerRoute(line('STORE_CLOSING', { shopId: null }), ALL)).toBe('/store-closing?day=x1');
  });
});
