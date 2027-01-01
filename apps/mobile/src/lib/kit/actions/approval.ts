import { approvalTitle, approveHint, decisionFor, documentRoute, needsCountReview, type ApprovalRequest } from '@/lib/approval-rules';
import { formatCurrency } from '@/lib/format';
import type { ActionContext, RecordAction } from '@/lib/kit/actions';
import type { Standing, StepRules } from '@/lib/kit/step-rules';

export type ApprovalFacts = Pick<ApprovalRequest, 'id' | 'approvalType' | 'referenceId' | 'status' | 'assignedTo' | 'approver' | 'documentNumber' | 'amount' | 'rejectionReason'>;
export type ApprovalAction = 'approve' | 'review-count' | 'reject';

/** It waits for this person: the server takes a decision from nobody else. */
const isTheirs = (request: ApprovalFacts, { me }: ActionContext) => decisionFor(request, me.id, false).kind === 'decide';

/** Decided by oneself as asked. It can have been given to somebody else meanwhile, or decided the other way on another phone. */
export const decidedBy = (userId: string, wanted: 'APPROVED' | 'REJECTED', reason?: string) => (request: ApprovalFacts | null): Standing => {
  if (request === null || request.status === 'PENDING') return 'open';
  const isOwn = request.status === wanted && (request.assignedTo ?? userId) === userId && (reason === undefined || request.rejectionReason === reason);
  return isOwn ? 'done' : 'other';
};

const OTHER = 'This request was already decided. What stands here is how it is now.';
const amountOf = ({ amount }: ApprovalFacts) => (amount == null ? '' : ` for ${formatCurrency(amount)}`);

/** Of both, what was decided is looked up with `decidedBy`, which knows the person. For entries of the books the server asks for "Confirm it’s you". */
export const APPROVE: StepRules<ApprovalFacts> = {
  ask: (request) => ({ title: `Approve ${approvalTitle(request)}${amountOf(request)}?`, message: approveHint(request.approvalType) ?? undefined, confirmLabel: 'Approve', icon: 'checkmark-circle-outline' }),
  done: (request) => `${approvalTitle(request)} approved`,
  stands: (request) => decidedBy(request?.assignedTo ?? '', 'APPROVED')(request),
  other: OTHER,
};
/** A window asks why. */
export const REJECT: StepRules<ApprovalFacts> = {
  done: (request) => `${approvalTitle(request)} rejected`,
  stands: (request) => decidedBy(request?.assignedTo ?? '', 'REJECTED')(request),
  other: OTHER,
};

export const APPROVAL_ACTIONS: readonly RecordAction<ApprovalFacts, ApprovalAction>[] = [
  // A count is approved on its own page, with a reason for each difference.
  { id: 'review-count', label: 'Review and approve', icon: 'clipboard-outline', when: (request, now) => isTheirs(request, now) && needsCountReview(request.approvalType) && documentRoute(request) !== null, may: () => true },
  { id: 'approve', label: 'Approve', icon: 'checkmark-circle-outline', when: (request, now) => isTheirs(request, now) && !needsCountReview(request.approvalType), may: () => true, step: APPROVE },
  { id: 'reject', label: 'Reject', icon: 'close-circle-outline', tone: 'danger', when: isTheirs, may: () => true, step: REJECT },
];
