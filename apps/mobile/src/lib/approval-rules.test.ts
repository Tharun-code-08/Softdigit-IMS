import { describe, expect, it } from 'vitest';
import { APPROVAL_TYPES, approvalLabel, approvalTitle, approveHint, canApproveFromList, commentProblem, documentRoute, isMoneyApproval, needsCountReview, isOverdue, pendingFor, rejectionReasonProblem } from './approval-rules';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';

describe('Approvals on the phone (mobile P14)', () => {
  it('names every type the server has in plain words', () => {
    for (const type of APPROVAL_TYPES) expect(approvalLabel(type)).not.toMatch(/_/);
    expect(approvalLabel('JOURNAL_ENTRY')).toBe('Journal entry');
    expect(approvalLabel('INVOICE_DUNNING')).toBe('Payment reminder');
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
    expect(documentRoute({ approvalType: 'JOURNAL_ENTRY', referenceId: ID })).toBeNull();
    expect(documentRoute({ approvalType: 'GOODS_RECEIPT', referenceId: '../x' })).toBeNull();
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
    expect(pendingFor('2026-11-29T07:00:00Z', now)).toBe('5h');
    expect(pendingFor('2026-11-29T11:50:00Z', now)).toBe('Just now');
  });

  it('needs a reason to reject and text to comment', () => {
    expect(rejectionReasonProblem('  ')).toMatch(/why/);
    expect(rejectionReasonProblem('Wrong supplier')).toBeNull();
    expect(rejectionReasonProblem('x'.repeat(501))).toMatch(/500/);
    expect(commentProblem('')).toMatch(/comment/);
    expect(commentProblem('Please attach the bill')).toBeNull();
  });
});
