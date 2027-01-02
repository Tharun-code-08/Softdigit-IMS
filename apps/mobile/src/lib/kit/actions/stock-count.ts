import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, type StepRules } from '@/lib/kit/step-rules';
import { isCancellable, isNotStarted, isSubmittable, mayCancel, type Stocktake } from '@/lib/stock-count';

export type StockCountFacts = { id: string; sessionNumber: string; status: string; approvalAssigneeId: string | null; startedById?: string | null; assignedCounterIds?: readonly string[] };
export type StockCountAction = 'submit' | 'approve' | 'post' | 'send-back' | 'cancel';

const count = needs('shop:write', 'stock_count:write');

export const STOCK_COUNT_ACTIONS: readonly RecordAction<StockCountFacts, StockCountAction>[] = [
  {
    id: 'submit',
    label: ({ status }) => (status === 'REJECTED' ? 'Submit the recount' : 'Submit for approval'),
    icon: 'paper-plane-outline',
    // Whoever approves it does not count it. One that was not started has nothing in it but zeros.
    when: ({ status, approvalAssigneeId }, { me }) => isSubmittable(status) && !isNotStarted(status) && approvalAssigneeId !== me.id,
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

// Steps of its own pages, which offer them themselves.

/** Starts counting. `without`: so many products are left out, as another count holds them. */
export const startStep = (without: number): StepRules<Stocktake> => ({
  ...(without > 0 ? { ask: () => ({ title: `Leave out ${without} product${without === 1 ? '' : 's'}?`, message: 'They are being counted in another count. This count starts without them.', confirmLabel: 'Start without them' }) } : {}),
  done: ({ sessionNumber }) => `Count ${sessionNumber} started`,
  stands: inState('COUNTING', 'REJECTED', 'PENDING_APPROVAL', 'APPROVED', 'POSTED'),
});
/** Brings products into this count that another one holds and has not counted. */
export const takeOverStep: StepRules<Stocktake> = {
  done: () => 'Moved into this count',
  stands: (count) => (count !== null && count.clashes.every(({ counted }) => counted) ? 'done' : 'open'),
  isRepeatable: true,
};
