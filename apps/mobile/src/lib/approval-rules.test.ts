import { describe, expect, it } from 'vitest';
import { APPROVAL_TYPES, approvalLabel, approvalStatuses, approvalTitle, approveHint, boxParams, canApproveFromList, commentProblem, decisionFor, documentNote, documentRoute, isMoneyApproval, needsCountReview, isOverdue, pendingFor, waitingLabel, waitingLabelWithoutMoney } from './approval-rules';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';

describe('Approvals on the phone', () => {
  it('names every type the server has in plain words', () => {
    for (const type of APPROVAL_TYPES) expect(approvalLabel(type)).not.toMatch(/_/);
    expect(approvalLabel('JOURNAL_ENTRY')).toBe('Journal entry');
    expect(approvalLabel('INVOICE_DUNNING')).toBe('Payment reminder');
    // As the menus call them: "Price quotes" and "Deals".
    expect([approvalLabel('SALES_QUOTATION'), approvalLabel('CRM_DEAL')]).toEqual(['Price quote', 'Deal']);
    expect(approvalLabel('SOMETHING_NEW_LATER')).toBe('Something new later');
  });

  it('journal and payment entries are money approvals, approved only from their page', () => {
    expect(isMoneyApproval('JOURNAL_ENTRY')).toBe(true);
    expect(isMoneyApproval('PAYMENT_ENTRY')).toBe(true);
    expect(canApproveFromList('PAYMENT_ENTRY')).toBe(false);
    expect(canApproveFromList('MATERIAL_REQUEST')).toBe(true);
    expect(canApproveFromList('GOODS_RECEIPT')).toBe(true);
  });

  it('approves a stock count only on its review screen, where each difference gets a reason', () => {
    expect(needsCountReview('INVENTORY_ADJUSTMENT')).toBe(true);
    expect(needsCountReview('GOODS_RECEIPT')).toBe(false);
    expect(canApproveFromList('INVENTORY_ADJUSTMENT')).toBe(false);
    expect(approveHint('INVENTORY_ADJUSTMENT')).toMatch(/cannot be undone/);
  });

  it('says what approving does where it matters', () => {
    expect(approveHint('INVOICE_DUNNING')).toMatch(/reminder/);
    expect(approveHint('JOURNAL_ENTRY')).toMatch(/books/);
    expect(approveHint('PURCHASE_ORDER')).toBeNull();
  });

  it('opens the document where the phone has its screen', () => {
    expect(documentRoute({ approvalType: 'GOODS_RECEIPT', referenceId: ID })).toBe(`/goods-receipts/${ID}`);
    expect(documentRoute({ approvalType: 'INVENTORY_ADJUSTMENT', referenceId: ID })).toBe(`/stock-count/${ID}/review`);
    expect(documentRoute({ approvalType: 'INVOICE_DUNNING', referenceId: ID })).toBe(`/invoices/${ID}`);
    expect(documentRoute({ approvalType: 'JOURNAL_ENTRY', referenceId: ID })).toBe(`/journal-entries/${ID}`);
    expect(documentRoute({ approvalType: 'PAYMENT_ENTRY', referenceId: ID })).toBe(`/payment-entries/${ID}`);
    expect(documentRoute({ approvalType: 'MATERIAL_REQUEST', referenceId: ID })).toBe(`/material-requests/${ID}`);
    expect(documentRoute({ approvalType: 'SALES_QUOTATION', referenceId: ID })).toBe(`/quotations/${ID}`);
    expect(documentRoute({ approvalType: 'RFQ', referenceId: ID })).toBeNull();
    expect(documentNote({ approvalType: 'RFQ' })).toMatch(/website/);
    // A deal opens here for who has the CRM on the phone.
    const deal = { approvalType: 'CRM_DEAL', referenceId: 'd-1' } as const;
    expect([documentRoute(deal, true), documentNote(deal, true)]).toEqual(['/crm/deal?id=d-1', null]);
    expect([documentRoute(deal), documentNote(deal)]).toEqual([null, expect.stringMatching(/website/)]);
    expect(documentNote({ approvalType: 'PURCHASE_ORDER' })).toBeNull();
    expect(documentRoute({ approvalType: 'GOODS_RECEIPT', referenceId: '../x' })).toBeNull();
  });

  it('offers a decision only to the person asked, and none while the workspace is read-only', () => {
    const asked = { status: 'PENDING' as const, assignedTo: 'me', approver: { id: 'me', name: 'Asha' } };
    expect(decisionFor(asked, 'me', false)).toEqual({ kind: 'decide' });
    expect(decisionFor(asked, 'me', true).kind).toBe('read-only');
    expect(decisionFor(asked, 'someone', false)).toEqual({ kind: 'waiting', note: 'Waiting for Asha.' });
    expect(decisionFor({ status: 'PENDING', assignedTo: 'x' }, 'me', false)).toEqual({ kind: 'waiting', note: 'Waiting for somebody else to decide.' });
    expect(decisionFor({ ...asked, status: 'APPROVED' }, 'me', false)).toEqual({ kind: 'decided' });
  });

  it('asks the server for each list', () => {
    expect(boxParams('waiting', 'APPROVED')).toMatchObject({ box: 'mine', status: 'PENDING', sortOrder: 'asc' });
    expect(boxParams('sent', 'APPROVED')).toMatchObject({ box: 'sent' });
    expect(boxParams('sent', 'APPROVED')).not.toHaveProperty('status');
    expect(boxParams('decided', 'REJECTED')).toMatchObject({ box: 'mine', status: 'REJECTED' });
  });

  it('counts what waits in words', () => {
    expect(waitingLabel(0)).toBeNull();
    expect(waitingLabel(undefined)).toBeNull();
    expect(waitingLabel(1)).toBe('1 approval waiting');
    expect(waitingLabel(4)).toBe('4 approvals waiting');
  });

  it('titles a request by its number, else its kind', () => {
    expect(approvalTitle({ approvalType: 'PAYMENT_ENTRY', documentNumber: 'PE-0042' })).toBe('PE-0042');
    expect(approvalTitle({ approvalType: 'PAYMENT_ENTRY', documentNumber: null })).toBe('Payment entry');
  });

  it('knows when a request is overdue', () => {
    expect(isOverdue({ requiredAt: '2026-01-01T00:00:00Z' }, Date.parse('2026-02-01'))).toBe(true);
    expect(isOverdue({ requiredAt: null })).toBe(false);
  });

  it('says how long a request has waited', () => {
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(pendingFor('2026-11-26T12:00:00Z', now)).toBe('3 days');
    expect(pendingFor('2026-11-29T07:00:00Z', now)).toBe('5 hours');
    expect(pendingFor('2026-11-29T11:50:00Z', now)).toBe('less than an hour');
  });

  it('says how one stands, that it is about money, and that it is late while it waits', () => {
    const now = Date.parse('2026-02-01');
    const late = { status: 'PENDING', approvalType: 'PAYMENT_ENTRY', requiredAt: '2026-01-01T00:00:00Z' } as const;
    expect(approvalStatuses(late, now).map(({ label }) => label)).toEqual(['Pending', 'Money', 'Overdue']);
    expect(approvalStatuses({ ...late, status: 'APPROVED', approvalType: 'PURCHASE_ORDER' }, now).map(({ label }) => label)).toEqual(['Approved']);
  });

  it('needs text to comment', () => {
    expect(commentProblem('')).toMatch(/comment/);
    expect(commentProblem('Please attach the bill')).toBeNull();
  });
});

describe('the approvals line with money approvals kept off phones', () => {
  it('counts only what the list shows, and does not count what it cannot see', () => {
    expect(waitingLabelWithoutMoney(['JOURNAL_ENTRY', 'PAYMENT_ENTRY'], 2)).toBeNull();
    expect(waitingLabelWithoutMoney(['JOURNAL_ENTRY', 'PURCHASE_ORDER'], 2)).toBe('1 approval waiting');
    expect(waitingLabelWithoutMoney(['JOURNAL_ENTRY'], 40)).toBe('Approvals waiting');
    expect(waitingLabelWithoutMoney([], null)).toBeNull();
  });
});
