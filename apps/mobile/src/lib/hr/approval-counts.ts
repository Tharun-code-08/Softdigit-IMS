/** What waits for HR about attendance, leave and phones, counted. The website's hooks/use-hr-approvals. */

/** In the order of the page. NOTICE: does not agree to the privacy notice, and checks in by phone. */
export const HR_APPROVAL_KINDS = ['CORRECTION', 'CHECK_IN', 'CHECK_OUT', 'DAY', 'EXTRA_TIME', 'HOLIDAY_WORK', 'LEAVE', 'PERMISSION', 'AFTER_LOCK', 'NEW_PHONE', 'NOTICE'] as const;
export type HrApprovalKind = (typeof HR_APPROVAL_KINDS)[number];

/**
 * `forOwner`: how many of the total only the Owner can decide. `withManagers`: how many requests a manager has to answer;
 * they are not in the total. `extra`: the company has extra time and work on holidays here.
 */
export type HrApprovalCounts = { total: number; kinds: Partial<Record<HrApprovalKind, number>>; forOwner: number; withManagers: number; extra?: boolean };

/** The line under "Approvals". */
export function waitingWords(total: number): string {
  return total > 0 ? `${total} waiting` : 'Nothing is waiting';
}
