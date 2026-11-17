import { describe, expect, it } from 'vitest';
import { approvalDeepLink, type ApprovalRequest } from './use-approvals';
describe('approval record links', () => {
  it.each([
    ['GOODS_RECEIPT', '/goods-receipts?record=doc-1'],
    ['PURCHASE_ORDER', '/purchase-orders?record=doc-1'],
    ['GOODS_ISSUE', '/goods-issues?record=doc-1'],
    ['SALES_ORDER', '/sales/doc-1'],
    ['JOURNAL_ENTRY', '/accounting/journals/doc-1'],
    ['PAYMENT_ENTRY', '/accounting/payment-entries/doc-1'],
  ])('opens an existing record route for %s', (approvalType, destination) => {
    expect(approvalDeepLink({ approvalType, referenceId:'doc-1' } as ApprovalRequest)).toBe(destination);
  });
});

it('links a dunning approval to its invoice page (apps plan S12)', () => {
  expect(approvalDeepLink({ approvalType: 'INVOICE_DUNNING', referenceId: 'i1' } as Parameters<typeof approvalDeepLink>[0])).toBe('/invoices/i1');
  expect(approvalDeepLink({ approvalType: 'RFQ', referenceId: 'r1' } as Parameters<typeof approvalDeepLink>[0])).toBe('/rfqs/r1');
});
