import type { Closing, ClosingStatus } from '@/hooks/use-store-closing';
import { overOrShort } from '@/lib/pos/cash-count';
import { formatMoney } from '@/lib/format';
import { formatDate } from '@/lib/kit/dates';

/** Which store day a page shows and what it says of it. What can be done with one stands in lib/kit/actions/store-day. Pure rules, tested in closing-rules.test.ts. */

/** The day of a closing, as YYYY-MM-DD. */
export const dayOf = ({ closingDate }: Pick<Closing, 'closingDate'>): string => closingDate.slice(0, 10);

type Listed = Pick<Closing, 'id' | 'closingDate' | 'status'>;
/** That of today, once it has been started. */
export const startedToday = <T extends Listed>(days: readonly T[], today: string): T | null => days.find((day) => dayOf(day) === today) ?? null;

/** The day to show: the one somebody has asked for, else today's, else the newest that is not done with. `days`: the newest first. */
export function dayToShow<T extends Listed>(days: readonly T[], { asked, today }: { asked?: string; today: string }): T | null {
  return days.find(({ id }) => id === asked) ?? startedToday(days, today) ?? days.find((day) => !isOver(day)) ?? null;
}

/**
 * What the day opens with when its cash is left empty. The server takes the count of the last day that is closed: not of one that still waits after it, which can be
 * yesterday.
 */
export function openingHint(days: readonly Pick<Closing, 'closingDate' | 'status' | 'actualCash'>[], today: string): string {
  const last = days.find((day) => isOver(day) && day.actualCash !== null && dayOf(day) < today);
  return last ? `Left empty, it is the ${formatMoney(Number(last.actualCash))} that was counted on ${formatDate(dayOf(last))}.` : 'Left empty, it starts with none.';
}

export const CLOSING_STATUS_TEXT: Record<ClosingStatus, string> = {
  DRAFT: 'Open: count the cash to close the day',
  REJECTED: 'Sent back: count again',
  PENDING_APPROVAL: 'Waiting for an owner or admin to approve',
  APPROVED: 'Approved: complete it to post the cash difference',
  COMPLETED: 'Closed',
};

/** Nothing more is to be done with it. */
export const isOver = ({ status }: Pick<Closing, 'status'>): boolean => status === 'COMPLETED';
/** Why it has to be counted again, or null. */
export const sentBackFor = ({ status, rejectionReason }: Pick<Closing, 'status' | 'rejectionReason'>): string | null => (status === 'REJECTED' ? (rejectionReason ?? '') : null);

/** What comes first where a button is missing, or null. */
export function closingHint({ status, submittedById, shifts }: Pick<Closing, 'status' | 'submittedById'> & { shifts: readonly { status: string }[] }, me: { id: string; mayWrite: boolean }): string | null {
  if (!me.mayWrite) return null;
  const open = shifts.filter((shift) => shift.status === 'OPEN').length;
  if (open > 0 && (status === 'DRAFT' || status === 'REJECTED')) return `Close the open till shift${open === 1 ? '' : 's'} first.`;
  return status === 'PENDING_APPROVAL' && submittedById === me.id ? 'You submitted this count, so someone else approves it.' : null;
}

/** "Counted ₹500.00 · matched", or how it stands while nobody has counted. Also of one till shift, with `uncounted` for it. */
export function countedText({ actualCash, variance }: { actualCash: string | number | null; variance: string | number }, uncounted: string): string {
  if (actualCash === null) return uncounted;
  return `Counted ${formatMoney(Number(actualCash))} · ${overOrShort(Number(variance)) ?? 'matched'}`;
}
