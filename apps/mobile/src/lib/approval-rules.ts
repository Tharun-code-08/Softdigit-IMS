import { documentStatus } from '@/lib/kit/document-status';
import type { Status } from '@/lib/kit/status';

/** Approvals on the phone: every type the server has, in plain words. Pure rules, tested in approval-rules.test.ts. */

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
  /** The one person who may approve or reject. */
  assignedTo?: string;
  approver?: { id: string; name: string } | null;
};

export type ApprovalComment = { id: string; comment: string; createdAt: string; user?: { id: string; name: string } | null };

/** One of each, as the menus of the phone call them. */
const LABELS: Record<ApprovalType, string> = {
  INVOICE_DUNNING: 'Payment reminder',
  GOODS_RECEIPT: 'Goods receipt',
  PURCHASE_ORDER: 'Purchase order',
  RFQ: 'Request for quotation',
  SALES_QUOTATION: 'Price quote',
  WAREHOUSE_TRANSFER: 'Stock transfer',
  INVENTORY_ADJUSTMENT: 'Stock count',
  JOURNAL_ENTRY: 'Journal entry',
  PAYMENT_ENTRY: 'Payment entry',
  MATERIAL_REQUEST: 'Material request',
  CRM_DEAL: 'Deal',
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

/** Money is approved only on the page of the request, after its lines are shown. Most other types can be approved from the list. */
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

/** The phone screen for the approval's document, when the phone has one. `opensCrm`: this person has the CRM on the phone. */
export function documentRoute(approval: Pick<ApprovalRequest, 'approvalType' | 'referenceId'>, opensCrm = false): string | null {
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
    case 'MATERIAL_REQUEST':
      return `/material-requests/${approval.referenceId}`;
    case 'SALES_QUOTATION':
      return `/quotations/${approval.referenceId}`;
    case 'JOURNAL_ENTRY':
      return `/journal-entries/${approval.referenceId}`;
    case 'PAYMENT_ENTRY':
      return `/payment-entries/${approval.referenceId}`;
    case 'CRM_DEAL':
      return opensCrm ? `/crm/deal?id=${approval.referenceId}` : null;
    default:
      return null;
  }
}

/** Said in place of "Open the document" when the phone has no screen for it. */
export function documentNote(approval: Pick<ApprovalRequest, 'approvalType'>, opensCrm = false): string | null {
  return ['RFQ', 'CRM_AUTOMATION', ...(opensCrm ? [] : ['CRM_DEAL'])].includes(approval.approvalType) ? 'This document opens on the website.' : null;
}

export type Decision =
  /** Approve and Reject are offered. */
  | { kind: 'decide' }
  /** Already approved or rejected. */
  | { kind: 'decided' }
  /** Nothing can be saved while the workspace is read-only. */
  | { kind: 'read-only'; note: string }
  /** Somebody else's to decide. */
  | { kind: 'waiting'; note: string };

/** The server takes a decision only from the person asked, and none while the workspace is read-only. */
export function decisionFor(
  approval: Pick<ApprovalRequest, 'status' | 'assignedTo' | 'approver'>,
  userId: string | null | undefined,
  readOnly: boolean,
): Decision {
  if (approval.status !== 'PENDING') return { kind: 'decided' };
  if (approval.assignedTo && approval.assignedTo !== userId) {
    const name = approval.approver?.name?.trim();
    return { kind: 'waiting', note: name ? `Waiting for ${name}.` : 'Waiting for somebody else to decide.' };
  }
  if (readOnly) return { kind: 'read-only', note: 'Your workspace is read-only, so this cannot be approved or rejected.' };
  return { kind: 'decide' };
}

/** The three lists: asked of me and waiting, asked by me, and decided by me. */
export type ApprovalBox = 'waiting' | 'sent' | 'decided';
export type DecidedStatus = 'APPROVED' | 'REJECTED';

/** The query for one of the lists. Waiting is oldest first; the others newest first. */
export function boxParams(box: ApprovalBox, decided: DecidedStatus): Record<string, string> {
  if (box === 'sent') return { box: 'sent', sortBy: 'createdAt', sortOrder: 'desc' };
  if (box === 'decided') return { box: 'mine', status: decided, sortBy: 'createdAt', sortOrder: 'desc' };
  return { box: 'mine', status: 'PENDING', sortBy: 'createdAt', sortOrder: 'asc' };
}

/** "3 approvals waiting", or null when there is nothing to say. */
export function waitingLabel(count: number | null | undefined): string | null {
  if (!count || count < 1) return null;
  return count === 1 ? '1 approval waiting' : `${count} approvals waiting`;
}

/**
 * The same line where money approvals are kept off phones: the server's count would include entries
 * the list does not show, so what the list holds is counted. `total` is all that wait, when it says.
 */
export function waitingLabelWithoutMoney(types: string[], total: number | null): string | null {
  const shown = types.filter((type) => !isMoneyApproval(type)).length;
  // With more than one page there is no telling how many of the rest are money.
  if (total !== null && total > types.length) return 'Approvals waiting';
  return waitingLabel(shown);
}

export function isOverdue(approval: Pick<ApprovalRequest, 'requiredAt'>, now = Date.now()): boolean {
  return !!approval.requiredAt && new Date(approval.requiredAt).getTime() < now;
}

/** How a request stands, and what there is to know before it is opened. */
export function approvalStatuses(request: Pick<ApprovalRequest, 'status' | 'approvalType' | 'requiredAt'>, now = Date.now()): Status[] {
  const isLate = request.status === 'PENDING' && isOverdue(request, now);
  return [
    documentStatus('approval', request.status),
    ...(isMoneyApproval(request.approvalType) ? [{ label: 'Money', tone: 'info' } as const] : []),
    ...(isLate ? [{ label: 'Overdue', tone: 'danger' } as const] : []),
  ];
}

/** "3 days", "5 hours", "less than an hour": how long the request has waited. */
export function pendingFor(createdAt: string, now = Date.now()): string {
  const hours = Math.floor((now - new Date(createdAt).getTime()) / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days} day${days > 1 ? 's' : ''}`;
  if (hours > 0) return `${hours} hour${hours > 1 ? 's' : ''}`;
  return 'less than an hour';
}

export function approvalTitle(approval: Pick<ApprovalRequest, 'approvalType' | 'documentNumber'>): string {
  return approval.documentNumber?.trim() || approvalLabel(approval.approvalType);
}

export function commentProblem(comment: string): string | null {
  const text = comment.trim();
  if (!text) return 'Write a comment first.';
  if (text.length > 1000) return 'Keep the comment under 1000 characters.';
  return null;
}
