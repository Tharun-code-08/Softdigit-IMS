import { describe, expect, it } from 'vitest';
import { accountNames, entryStatus, isRoleRefusal, toJournalEntry, toPaymentEntry } from './entry-view';

const accounts = accountNames([{ id: 'a1', code: '1200', name: 'Trade receivables' }, { id: 'a2', code: '4000', name: 'Sales' }]);

describe('journal and payment entries on the phone', () => {
  it('shows every line of a journal entry with its account', () => {
    const view = toJournalEntry(
      {
        id: 'j1',
        entryNumber: 'JE-0007',
        entryType: 'JOURNAL',
        status: 'PENDING_APPROVAL',
        postingDate: '2027-01-02T00:00:00.000Z',
        totalDebit: '100.00',
        totalCredit: '100.00',
        items: [
          { id: 'l1', accountId: 'a1', partyType: 'CUSTOMER', partyId: 'c1', debit: '100.00', credit: '0.00' },
          { id: 'l2', accountId: 'gone', debit: '0', credit: '100.00', remarks: 'Being sale' },
        ],
      },
      accounts,
    )!;
    expect(view.status).toBe('Waiting for approval');
    expect(view.lines).toMatchObject([
      { title: '1200 Trade receivables', party: { type: 'CUSTOMER', id: 'c1' }, debit: '100.00', credit: null },
      { title: 'Account name not shown', party: null, debit: null, credit: '100.00', note: 'Being sale' },
    ]);
    expect(view.amounts).toEqual([{ label: 'Total debit', value: '100.00' }, { label: 'Total credit', value: '100.00' }]);
  });

  it('shows who a payment is with and what it is set against', () => {
    const view = toPaymentEntry({
      id: 'p1',
      entryNumber: 'PE-0003',
      paymentType: 'PAY',
      status: 'SUBMITTED',
      postingDate: '2027-01-02',
      partyName: 'Rao Supplies',
      method: 'BANK_TRANSFER',
      accountName: 'Current account',
      amount: '1000.00',
      tdsAmount: '20.00',
      paidOut: '980.00',
      unallocated: '0.00',
      allocations: [
        { id: 'x', documentType: 'SUPPLIER_BILL', documentNumber: 'B-12', amount: '1000.00', reversed: false },
        { id: 'y', documentType: 'SUPPLIER_BILL', documentNumber: 'B-9', amount: '5.00', reversed: true },
      ],
    })!;
    expect(view.status).toBe('Posted');
    expect(view.facts).toContainEqual({ label: 'Paid to', value: 'Rao Supplies' });
    expect(view.facts).toContainEqual({ label: 'Method', value: 'Bank transfer' });
    expect(view.amounts.map((a) => a.label)).toEqual(['Amount', 'TDS deducted', 'Paid from the account']);
    expect(view.lines).toMatchObject([{ title: 'Bill B-12', amount: '1000.00' }]);
  });

  it('shows what a payment waiting for approval asks to be set against, which nothing is yet', () => {
    const pending = {
      id: 'p2',
      paymentType: 'PAY',
      status: 'PENDING_APPROVAL',
      postingDate: '2027-01-02',
      partyName: 'Rao Supplies',
      amount: '1000.00',
      tdsAmount: '0',
      tdsSectionCode: '194C',
      paidOut: '1000.00',
      unallocated: '0.00',
      allocations: [],
      requestedAllocations: [
        { documentType: 'SUPPLIER_BILL', documentId: 'b1', documentNumber: 'B-12', amount: '600.10' },
        { documentType: 'SUPPLIER_BILL', documentId: 'b2', documentNumber: 'B-13', amount: '300.20' },
      ],
    };
    const view = toPaymentEntry(pending)!;
    expect(view.linesTitle).toBe('To be set against');
    expect(view.lines).toMatchObject([{ title: 'Bill B-12', amount: '600.10' }, { title: 'Bill B-13', amount: '300.20' }]);
    expect(view.amounts).toContainEqual({ label: 'Not set against a bill', value: '99.7' });
    expect(view.facts).toContainEqual({ label: 'TDS to be deducted under', value: '194C' });
    expect(view.unresolved).toBe(false);
    // A bill whose number did not come is not approved unseen.
    expect(toPaymentEntry({ ...pending, requestedAllocations: [{ documentType: 'SUPPLIER_BILL', documentId: 'b1', amount: '600.00' }] })!.unresolved).toBe(true);
  });

  it('takes only a refusal of the role as one', () => {
    expect(isRoleRefusal(403, 'FORBIDDEN')).toBe(true);
    expect(isRoleRefusal(403, undefined)).toBe(true);
    expect(isRoleRefusal(403, 'MODULE_DISABLED')).toBe(false);
    expect(isRoleRefusal(403, 'PLAN_FEATURE_REQUIRED')).toBe(false);
    expect(isRoleRefusal(500, undefined)).toBe(false);
  });

  it('reads nothing into an answer that is not an entry', () => {
    expect(toJournalEntry(null, {})).toBeNull();
    expect(toPaymentEntry({})).toBeNull();
    expect(entryStatus('SOMETHING_ELSE')).toBe('Something else');
    expect(accountNames(undefined)).toEqual({});
  });
});
