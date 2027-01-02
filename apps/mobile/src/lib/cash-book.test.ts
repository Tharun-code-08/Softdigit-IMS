import { describe, expect, it } from 'vitest';
import { accountText, bankFacts, cashAccounts, daysOf, daysText, ledgerDays, readLedger, together, toLedgerLine, withBanks, withoutNumber, type CashAccount } from './cash-book';

const sides = (debit: string, credit: string) => ({ debit, credit });
const money = (value: number) => `₹${value}`;
const REPORT = {
  to: '2027-01-03',
  rows: [
    { accountId: 'cash', name: 'Cash', accountType: 'CASH', period: sides('9200.00', '1150.00'), closing: sides('18450.00', '0.00') },
    { accountId: 'hdfc', name: 'HDFC 4821', accountType: 'BANK', period: sides('0.00', '0.00'), closing: sides('0.00', '300.10') },
    { accountId: 'rent', name: 'Office rent', accountType: null, period: sides('200.00', '0.00'), closing: sides('200.00', '0.00') },
    { accountId: 'debtors', name: 'Trade receivables', accountType: 'RECEIVABLE', period: sides('0.00', '0.00'), closing: sides('90.00', '0.00') },
  ],
};
const account = (more: Partial<CashAccount> = {}): CashAccount => ({ id: 'cash', name: 'Cash', kind: 'CASH', balance: 100, cameIn: 0, wentOut: 0, unmatched: 0, ...more });

describe('the cash and bank accounts', () => {
  it('are the two kinds alone: a debit came in, a credit went out', () => {
    expect(cashAccounts(REPORT)).toEqual({
      asOf: '2027-01-03',
      accounts: [
        { id: 'cash', name: 'Cash', kind: 'CASH', balance: 18450, cameIn: 9200, wentOut: 1150, unmatched: 0 },
        { id: 'hdfc', name: 'HDFC 4821', kind: 'BANK', balance: -300.1, cameIn: 0, wentOut: 0, unmatched: 0 },
      ],
    });
    expect(cashAccounts({})).toEqual({ asOf: '', accounts: [] });
  });

  it('are added up to the paisa', () => {
    expect(together([account({ balance: 0.1 }), account({ balance: 0.2 }), account({ balance: -300.1 })])).toBe(-299.8);
  });

  it('have the name of the bank, and of its number nothing but the end', () => {
    const facts = bankFacts({ glAccountId: 'hdfc', bankName: 'HDFC Bank', accountNumber: '50200012344821', statement: { unreconciled: 12 } });
    expect(facts).toEqual({ accountId: 'hdfc', name: 'HDFC Bank ••4821', unmatched: 12 });
    const { accounts } = cashAccounts(REPORT);
    expect(withBanks(accounts, [facts]).map(({ name, unmatched }) => [name, unmatched])).toEqual([['Cash', 0], ['HDFC Bank ••4821', 12]]);
    // The banks could not be read.
    expect(withBanks(accounts, undefined)).toEqual(accounts);
  });

  it('say what moved today, what is below zero, and what the bank does not know', () => {
    expect(accountText(account({ cameIn: 9200, wentOut: 1150 }), money)).toBe('Today in ₹9200, out ₹1150');
    expect(accountText(account({ balance: -5 }), money)).toBe('Below zero · Nothing in or out today');
    expect(accountText(account({ kind: 'BANK', balance: -5, unmatched: 1 }), money)).toBe('Overdrawn · Nothing in or out today · 1 entry not matched with the bank');
    expect(accountText(account({ kind: 'BANK', unmatched: 2 }), money)).toContain('2 entries not matched');
  });
});

describe('the days of an account', () => {
  const TODAY = '2027-01-10';
  it('are today, and always both of them', () => {
    expect(ledgerDays({}, TODAY, true)).toEqual({ from: TODAY, to: TODAY });
    expect(ledgerDays({ from: '2027-01-02' }, TODAY, true)).toEqual({ from: '2027-01-02', to: TODAY });
    expect(ledgerDays({ from: '2027-01-02', to: '2027-01-05' }, TODAY, true)).toEqual({ from: '2027-01-02', to: '2027-01-05' });
  });

  it('end today, and stand the right way round', () => {
    expect(ledgerDays({ from: '2027-01-02', to: '2028-01-01' }, TODAY, true)).toEqual({ from: '2027-01-02', to: TODAY });
    expect(ledgerDays({ from: '2027-01-08', to: '2027-01-05' }, TODAY, true)).toEqual({ from: '2027-01-05', to: '2027-01-05' });
    expect(ledgerDays({ from: '2028-01-01' }, TODAY, true)).toEqual({ from: TODAY, to: TODAY });
  });

  it('are one day with an older server', () => {
    expect(ledgerDays({ from: '2027-01-02', to: '2027-01-05' }, TODAY, false)).toEqual({ from: '2027-01-05', to: '2027-01-05' });
  });

  it('can be open at the start', () => {
    const days = ledgerDays({ to: '2027-01-05' }, TODAY, true);
    expect(days.from < '2001-01-01').toBe(true);
    expect([daysOf(days), daysText(days)]).toEqual([{ to: '2027-01-05' }, 'Until 5 Jan 2027']);
    expect(daysText({ from: '2027-01-02', to: '2027-01-05' })).toBe('2 Jan 2027 to 5 Jan 2027');
  });
});

describe('the lines of an account', () => {
  const line = (entryId: string, debit: string, credit: string, balance: string, more = {}) => ({ entryId, sourceId: 'r1', sourceType: 'PAYMENT_RECEIPT', postingDate: '2027-01-03', reference: 'RCPT-0091', description: 'Receipt RCPT-0091 from Anand Stores for INV-0012', remarks: null, shopId: 's1', debit, credit, balance, ...more });
  const figures = { openingBalance: '10400.00', closingBalance: '10900.00', totals: sides('1500.00', '1000.00') };
  const older = line('a', '1500.00', '0.00', '11900.00');
  const newer = line('b', '0.00', '1000.00', '10900.00');

  it('say what it was, which way it went, and what was there then', () => {
    expect(toLedgerLine(older)).toEqual({ id: 'a', title: 'RCPT-0091', text: 'From Anand Stores for INV-0012', date: '2027-01-03', amount: 1500, isIn: true, after: 11900, sourceType: 'PAYMENT_RECEIPT', sourceId: 'r1', shopId: 's1' });
    expect(toLedgerLine(newer)).toMatchObject({ amount: 1000, isIn: false, after: 10900 });
    expect(toLedgerLine({ ...older, sourceType: 'STORE_CLOSING', reference: null, description: null, remarks: 'Change given wrongly', shopId: null })).toMatchObject({ title: 'Store closing', text: 'Change given wrongly', shopId: null });
  });

  it('do not say their number twice, and lose no other word', () => {
    expect(withoutNumber('Payment SPAY-17 to Sri Traders for BILL-4', 'SPAY-17')).toBe('To Sri Traders for BILL-4');
    expect(withoutNumber('Receipt RCPT-91 reversed: cheque came back', 'RCPT-91')).toBe('Reversed: cheque came back');
    expect(withoutNumber('PE-3: received from Anand Stores', 'PE-3')).toBe('Received from Anand Stores');
    expect(withoutNumber('Cancellation of PE-3: wrong bank', 'PE-3')).toBe('Cancellation of PE-3: wrong bank');
    expect(withoutNumber('Tea and snacks', 'JV-1')).toBe('Tea and snacks');
    expect(withoutNumber('Tea', '')).toBe('Tea');
  });

  it('come a page at a time, the newest first', () => {
    const page = readLedger({ success: true, data: { ...figures, lines: [newer, older], nextCursor: 'a' } }, toLedgerLine);
    expect(page).toMatchObject({ next: 'a', atStart: 10400, atEnd: 10900, cameIn: 1500, wentOut: 1000, isCut: false });
    expect(page.items.map(({ id }) => id)).toEqual(['b', 'a']);
    expect(readLedger({ data: { ...figures, lines: [], nextCursor: null } }, toLedgerLine)).toMatchObject({ items: [], next: null });
  });

  it('are turned round where an older server sends the oldest first, which also says when it left some out', () => {
    const whole = readLedger({ data: { ...figures, lines: [older, newer], truncated: true } }, toLedgerLine);
    expect(whole.items.map(({ id }) => id)).toEqual(['b', 'a']);
    expect([whole.next, whole.isCut]).toEqual([null, true]);
  });
});
