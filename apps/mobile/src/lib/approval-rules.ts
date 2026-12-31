/**
 * Approvals on the phone (mobile roadmap P14): every type the server has, in plain words. Pure
 * rules, tested in approval-rules.test.ts.
 */

export const APPROVAL_TYPES = [
  'INVOICE_DUNNING',
  'GOODS_RECEIPT',
  'PURCHASE_ORDER',
  'RFQ',
  'SALES_QUOTATION',
  'WAREHOUSE_TRANSFER',
  'INVENTORY_ADJUSTMENT',
  'JOURNAL_ENTRY',
  'PAYMENT_ENTRY',
  'MATERIAL_REQUEST',
  'CRM_DEAL',
  'CRM_AUTOMATION',
] as const;

export type ApprovalType = (typeof APPROVAL_TYPES)[number];

export type ApprovalRequest = {
  id: string;
  approvalType: ApprovalType | string;
  referenceId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  documentNumber?: string | null;
  amount?: number | null;
  description?: string | null;
  rejectionReason?: string | null;
  requiredAt?: string | null;
  createdAt: string;
  requestedBy?: string;
  requester?: { id: string; name: string } | null;
};

export type ApprovalComment = { id: string; comment: string; createdAt: string; user?: { id: string; name: string } | null };

const LABELS: Record<ApprovalType, string> = {
  INVOICE_DUNNING: 'Payment reminder',
  GOODS_RECEIPT: 'Goods receipt',
  PURCHASE_ORDER: 'Purchase order',
  RFQ: 'Request for quotation',
  SALES_QUOTATION: 'Sales quotation',
  WAREHOUSE_TRANSFER: 'Stock transfer',
  INVENTORY_ADJUSTMENT: 'Stock count',
  JOURNAL_ENTRY: 'Journal entry',
  PAYMENT_ENTRY: 'Payment entry',
  MATERIAL_REQUEST: 'Material request',
  CRM_DEAL: 'Sales deal',
  CRM_AUTOMATION: 'Automation',
};

/** A type the server added after this app version still shows, in readable words. */
export function approvalLabel(type: string): string {
  if ((APPROVAL_TYPES as readonly string[]).includes(type)) return LABELS[type as ApprovalType];
  const words = type.toLowerCase().split('_').filter(Boolean).join(' ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Request';
}

/** Journal and payment entries move money: the phone asks "Confirm it's you" (server-enforced). */
export function isMoneyApproval(type: string): boolean {
  return type === 'JOURNAL_ENTRY' || type === 'PAYMENT_ENTRY';
}

/**
 * Approved choice 3: money approvals are approved only from their detail page, after the amount
 * and description are shown. Other types may still be approved straight from the list.
 */
export function canApproveFromList(type: string): boolean {
  return !isMoneyApproval(type) && !needsCountReview(type);
}

/**
 * A stock count is approved only on its review screen: approving posts the adjustments, and the approver gives a
 * reason for every line that differs. The server refuses an approval without them from this build.
 */
export function needsCountReview(type: string): boolean {
  return type === 'INVENTORY_ADJUSTMENT';
}

/** What the request says about the payment reminder: approving sends it. */
export function approveHint(type: string): string | null {
  if (type === 'INVOICE_DUNNING') return 'Approving sends the payment reminder to the customer.';
  if (isMoneyApproval(type)) return 'Approving posts it to the books.';
  if (type === 'INVENTORY_ADJUSTMENT') return 'Approving posts the count: stock changes to the counted quantities and this cannot be undone. Open the count to give a reason for each difference.';
  return null;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;

/** The phone screen for the approval's document, when the phone has one. */
export function documentRoute(approval: Pick<ApprovalRequest, 'approvalType' | 'referenceId'>): string | null {
  if (!ID.test(approval.referenceId ?? '')) return null;
  switch (approval.approvalType) {
    case 'GOODS_RECEIPT':
      return `/goods-receipts/${approval.referenceId}`;
    case 'PURCHASE_ORDER':
      return `/purchase-orders/${approval.referenceId}`;
    case 'WAREHOUSE_TRANSFER':
      return `/stock-transfers/${approval.referenceId}`;
    case 'INVENTORY_ADJUSTMENT':
      // A submitted count is reviewed, not counted.
      return `/stock-count/${approval.referenceId}/review`;
    case 'INVOICE_DUNNING':
      return `/invoices/${approval.referenceId}`;
    default:
      return null;
  }
}

export function isOverdue(approval: Pick<ApprovalRequest, 'requiredAt'>, now = Date.now()): boolean {
  return !!approval.requiredAt && new Date(approval.requiredAt).getTime() < now;
}

/** "3 days", "5h", "Just now": how long the request has waited. */
export function pendingFor(createdAt: string, now = Date.now()): string {
  const hours = Math.floor((now - new Date(createdAt).getTime()) / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days} day${days > 1 ? 's' : ''}`;
  if (hours > 0) return `${hours}h`;
  return 'Just now';
}

export function approvalTitle(approval: Pick<ApprovalRequest, 'approvalType' | 'documentNumber'>): string {
  return approval.documentNumber?.trim() || approvalLabel(approval.approvalType);
}

/** A rejection needs a reason the requester can act on. */
export function rejectionReasonProblem(reason: string): string | null {
  const text = reason.trim();
  if (!text) return 'Say why this request is being rejected.';
  if (text.length > 500) return 'Keep the reason under 500 characters.';
  return null;
}

export function commentProblem(comment: string): string | null {
  const text = comment.trim();
  if (!text) return 'Write a comment first.';
  if (text.length > 1000) return 'Keep the comment under 1000 characters.';
  return null;
}
