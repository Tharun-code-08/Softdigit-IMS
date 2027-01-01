import { describe, expect, it } from 'vitest';
import { balanceText, creditState, documentRoute, kindLabel, lateness, statementFileName, statementPdfUrl, statementShop, statementUrl, toPartyFinance, toStatement } from './party-money';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const range = { from: '2026-04-01', to: '2026-11-29' };

describe('Customer and supplier money on the phone (mobile 2.2, N1)', () => {
  it('reads the server’s money panel, and refuses something that is not one', () => {
    const f = toPartyFinance({ partyType: 'CUSTOMER', partyId: ID, partyName: 'Asha Stores', open: null, creditLimit: '50000.00', creditAvailable: '-200.00' });
    expect(f).toMatchObject({ partyName: 'Asha Stores', documents: [], open: null, gstin: null });
    expect(toPartyFinance({})).toBeNull();
    expect(toPartyFinance(null)).toBeNull();
  });

  it('shows the credit limit only for customers who have one, and flags going over', () => {
    expect(creditState({ partyType: 'CUSTOMER', creditLimit: '50000.00', creditAvailable: '-200.00' })).toEqual({ limit: '50000.00', available: '-200.00', over: true });
    expect(creditState({ partyType: 'CUSTOMER', creditLimit: null, creditAvailable: null })).toBeNull();
    expect(creditState({ partyType: 'SUPPLIER', creditLimit: '1.00', creditAvailable: '1.00' })).toBeNull();
  });

  it('opens a customer’s invoice; supplier bills wait for 2.4', () => {
    expect(documentRoute('CUSTOMER', { id: ID })).toBe(`/invoices/${ID}`);
    expect(documentRoute('SUPPLIER', { id: ID })).toBe(`/supplier-bills/${ID}`);
    expect(documentRoute('SUPPLIER', { id: '../x' })).toBeNull();
    expect(documentRoute('CUSTOMER', { id: '../x' })).toBeNull();
  });

  it('names document and entry types in plain words', () => {
    expect(kindLabel('INVOICE')).toBe('Invoice');
    expect(kindLabel('TDS')).toBe('TDS deducted');
    expect(kindLabel('SOMETHING_NEW')).toBe('Something new');
    expect(lateness(1)).toBe('1 day late');
    expect(lateness(0)).toBeNull();
  });

  it('builds the statement and PDF addresses for each kind of party', () => {
    expect(statementUrl('CUSTOMER', ID, range)).toBe(`/statements/customers/${ID}?date_from=2026-04-01&date_to=2026-11-29`);
    expect(statementUrl('SUPPLIER', ID, range)).toBe(`/statements/suppliers/${ID}?date_from=2026-04-01&date_to=2026-11-29`);
    expect(statementPdfUrl('CUSTOMER', ID, range)).toBe(`/accounting/statements/${ID}/pdf?from=2026-04-01&to=2026-11-29`);
    expect(statementPdfUrl('SUPPLIER', ID, range)).toBe(`/accounting/statements/suppliers/${ID}/pdf?from=2026-04-01&to=2026-11-29`);
    expect(statementPdfUrl('SUPPLIER', 'bad id', range)).toBeNull();
    expect(statementFileName('Asha Stores & Co.', range)).toBe('Statement-Asha-Stores-Co-2026-11-29.pdf');
  });

  it('asks a supplier statement for its shop, and offers its PDF only for the person’s own', () => {
    expect(statementUrl('SUPPLIER', ID, range, ID)).toBe(`/statements/suppliers/${ID}?date_from=2026-04-01&date_to=2026-11-29&shop_id=${ID}`);
    expect(statementShop('SUPPLIER', null, '')).toEqual({ mustPick: true, shopId: undefined, ready: false, pdf: false });
    expect(statementShop('SUPPLIER', null, ID)).toMatchObject({ shopId: ID, ready: true, pdf: false });
    expect(statementShop('SUPPLIER', ID, '')).toMatchObject({ mustPick: false, ready: true, pdf: true });
    expect(statementShop('CUSTOMER', null, '')).toMatchObject({ mustPick: false, ready: true, pdf: true });
  });

  it('reads the statement numbers as numbers and the balance in words', () => {
    expect(toStatement({ openingBalance: '100', closingBalance: 50, entries: [{ date: '2026-11-01', type: 'PAYMENT', reference: 'R1', description: '', debit: '0', credit: '50', balance: '50' }] })).toMatchObject({ openingBalance: 100, entries: [{ credit: 50, balance: 50 }] });
    expect(balanceText('CUSTOMER', 500)).toBe('They owe you');
    expect(balanceText('CUSTOMER', -20)).toBe('You owe them (credit)');
    expect(balanceText('SUPPLIER', 500)).toBe('You owe them');
    expect(balanceText('SUPPLIER', 0)).toBe('Settled');
  });
});
