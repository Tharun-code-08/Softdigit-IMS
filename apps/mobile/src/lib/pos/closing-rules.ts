import type { ClosingStatus } from '../../hooks/use-store-closing';

/** What a person may do with a store day now (the server checks the same). */
export function closingActions(
  closing: { status: ClosingStatus; submittedById: string | null; shifts: { status: 'OPEN' | 'CLOSED' }[] },
  me: { id: string; role: string | null | undefined; canWrite: boolean },
) {
  const approver = me.role === 'OWNER' || me.role === 'ADMIN';
  const open = closing.status === 'DRAFT' || closing.status === 'REJECTED';
  return {
    /** Count and submit: only once the day's till shifts are closed. */
    submit: me.canWrite && open,
    openShifts: closing.shifts.filter((s) => s.status === 'OPEN').length,
    /** An owner or admin who did not submit it. */
    decide: me.canWrite && approver && closing.status === 'PENDING_APPROVAL' && closing.submittedById !== me.id,
    complete: me.canWrite && closing.status === 'APPROVED',
  };
}

export const CLOSING_STATUS_TEXT: Record<ClosingStatus, string> = {
  DRAFT: 'Open: count the cash to close the day',
  REJECTED: 'Sent back: count again',
  PENDING_APPROVAL: 'Waiting for an owner or admin to approve',
  APPROVED: 'Approved: complete it to post the cash difference',
  COMPLETED: 'Closed',
};
