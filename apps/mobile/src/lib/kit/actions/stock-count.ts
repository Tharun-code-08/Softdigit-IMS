import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';
import { isCancellable, isSubmittable, mayCancel } from '@/lib/stock-count';

export type StockCountFacts = { id: string; sessionNumber: string; status: string; approvalAssigneeId: string | null; startedById?: string | null; assignedCounterIds?: readonly string[] };
export type StockCountAction = 'submit' | 'approve' | 'post' | 'send-back' | 'cancel';

const count = needs('shop:write', 'stock_count:write');

export const STOCK_COUNT_ACTIONS: readonly RecordAction<StockCountFacts, StockCountAction>[] = [
  {
    id: 'submit',
    label: ({ status }) => (status === 'REJECTED' ? 'Submit the recount' : 'Submit for approval'),
    icon: 'paper-plane-outline',
    // Whoever approves it does not count it.
    when: ({ status, approvalAssigneeId }, { me }) => isSubmittable(status) && approvalAssigneeId !== me.id,
    may: count,
    step: {
      ask: ({ sessionNumber }) => ({ title: `Submit ${sessionNumber} for approval?`, message: 'The count can’t be changed after that. Stock is not changed until the approver approves it.', confirmLabel: 'Submit for approval' }),
      done: ({ sessionNumber }) => `${sessionNumber} submitted for approval`,
      stands: inState('PENDING_APPROVAL', 'APPROVED', 'POSTED'),
      isRepeatable: true,
    },
  },
  {
    id: 'approve',
    label: 'Approve and post',
    icon: 'checkmark-done-outline',
    when: ({ status, approvalAssigneeId }, { me }) => status === 'PENDING_APPROVAL' && approvalAssigneeId === me.id,
    may: needs('shop:write'),
    step: {
      ask: ({ sessionNumber }) => ({ title: `Approve and post ${sessionNumber}?`, message: 'Stock is adjusted by the differences. This can’t be undone.', confirmLabel: 'Approve and post', tone: 'danger' }),
      done: ({ sessionNumber }) => `${sessionNumber} approved and posted. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
  {
    // For one that was approved before approving also posted it.
    id: 'post',
    label: 'Post adjustments',
    icon: 'checkmark-done-outline',
    when: ({ status }) => status === 'APPROVED',
    may: needs('shop:write'),
    step: {
      ask: ({ sessionNumber }) => ({ title: `Post the adjustments of ${sessionNumber}?`, message: 'Stock is adjusted by the differences. This can’t be undone.', confirmLabel: 'Post adjustments', tone: 'danger' }),
      done: ({ sessionNumber }) => `${sessionNumber} posted. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
  {
    id: 'send-back',
    label: 'Send back for a recount',
    icon: 'arrow-undo-outline',
    isAside: true,
    when: ({ status, approvalAssigneeId }, { me }) => status === 'PENDING_APPROVAL' && approvalAssigneeId === me.id,
    may: needs('shop:write'),
    step: { done: ({ sessionNumber }) => `${sessionNumber} sent back for a recount`, stands: inState('REJECTED'), isRepeatable: true },
  },
  {
    id: 'cancel',
    label: 'Cancel this count',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: (record, { me }) => isCancellable(record.status) && mayCancel(record, me),
    may: count,
    step: { done: ({ sessionNumber }) => `${sessionNumber} cancelled`, stands: inState('CANCELLED') },
  },
];
