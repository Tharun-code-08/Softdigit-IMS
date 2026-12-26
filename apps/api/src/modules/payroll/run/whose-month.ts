import { type PayrollRunStatus, RoleName } from '@prisma/client';
import { hrRefusal } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';

/**
 * Whose the month of a person is: people whose pay is hidden are paid by the run of the Owner, everybody else by the run of HR.
 * Everything that asks it asks here: the calculation, the inputs, the counts and the first open month. No database here.
 */

/** Whether somebody may know of the runs of the Owner's. For everybody else each of them is a run that does not exist. */
export const seesOwnersRuns = ({ role, apiKeyId, supportSessionId }: Pick<RequestUser, 'role' | 'apiKeyId' | 'supportSessionId'>): boolean =>
  role === RoleName.OWNER && !apiKeyId && !supportSessionId;

/** Before the Owner's own run is made, or what is typed for it is read. */
export function assertOwnersRuns(user: RequestUser): void {
  if (!seesOwnersRuns(user)) throw hrRefusal('OWNER_ONLY', 'Only the Owner makes a run for people whose pay is hidden.');
}

/** How far a month is for one person. NOT_PAID: the run that should have had it is finished without them, so a later one pays it. */
export type MonthState = 'OPEN' | 'NOT_PAID' | 'IN_REVIEW' | 'APPROVED';
export function stateOf(held: { status: PayrollRunStatus } | undefined, isMissed: boolean): MonthState {
  if (held) return held.status === 'REVIEW' ? 'IN_REVIEW' : 'APPROVED';
  return isMissed ? 'NOT_PAID' : 'OPEN';
}

/** The run from review on that holds the month of a person already. */
export type Taken = { runId: string; ownerOnly: boolean };
export type WhoseMonth = {
  isHidden: boolean;
  taken: Taken | undefined;
  /** As in isLastWay. */
  isLastWay: boolean;
};

/**
 * Somebody who is shown again stays in the draft of the Owner that already holds them, once the run of HR for that month is
 * finished: no other run can take the month any more. When the run of HR is sent back, they are in that one.
 */
export const isLastWay = ({ isHidden, inOwnersDraft, isHrFinished }: { isHidden: boolean; inOwnersDraft: boolean; isHrFinished: boolean }): boolean =>
  !isHidden && inOwnersDraft && isHrFinished;

/** Whether the month is in the hands of the Owner. The first run that reaches review keeps it, whatever is hidden or shown later. */
export const isOwners = ({ isHidden, taken, isLastWay: isLast }: WhoseMonth): boolean => (taken ? taken.ownerOnly : isHidden || isLast);

/** Whether a run holds the month, so that nobody is in two runs for it. `id`: null for a run that is not made yet. */
export const belongs = (whose: WhoseMonth, run: { id: string | null; ownerOnly: boolean }): boolean =>
  whose.taken ? whose.taken.runId === run.id : isOwners(whose) === run.ownerOnly;
