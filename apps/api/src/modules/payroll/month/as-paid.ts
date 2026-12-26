import { JOB_ACTIONS, type HrAction, type HrChange } from '../../employees/hr-history';
import { type Employment, workingPeriod } from '../../hr-setup/roster-day';
import { monthOf, type PayMonth } from '../month-pay';
import type { PricedEntry } from '../pay-amounts';
import { formatDay, parseDay } from '../pay-lines';
import { monthsLater } from '../pay-months';
import { employedThen, isFromClosed, type StoredSlip } from './old-month';
import { isNumberKind, type MonthInput } from './typed-inputs';

/**
 * Which paid months are still as they were paid, so that nothing of them is worked out again and none of their days are read. No database
 * here. The payslip of such a month was the one of its review, and it says something else only when what it was made from is another one
 * now: closed days of the month or of the week before it, the pay, a number that was typed, a pay part, the job, the usual shift, a day
 * off that another payslip has paid ahead, or money that a later run has paid or claimed for the month. Whatever the month is made from has
 * to be asked for here too. In doubt a month is not as it was paid: then it is read and worked out, and the result decides.
 */

/** A change can be stamped before it waits for a review to end, and be saved after it. No step of these takes longer. */
const WAITS_MS = 2 * 60_000;
/** Whether something came after the review of a payslip, or so shortly before it that the review may not know of it. */
const sinceReview = ({ run: { reviewedAt } }: Pick<StoredSlip, 'run'>) => (at: Date | null): boolean => !!at && (!reviewedAt || at.getTime() >= reviewedAt.getTime() - WAITS_MS);
/** The earliest moment that counts for one of these payslips. Null: one has no review, so everything counts. */
export function earliestSince(slips: readonly Pick<StoredSlip, 'run'>[]): Date | null {
  const times = slips.map(({ run: { reviewedAt } }) => reviewedAt?.getTime() ?? null);
  return times.includes(null) ? null : new Date(Math.min(...(times as number[])) - WAITS_MS);
}

/** The lines of the history that can say something else about the days of a paid month. */
export const DAYS_CHANGE = ['EMPLOYEE_CHANGED', ...JOB_ACTIONS, 'USUAL_SHIFT_SET', 'USUAL_SHIFT_TAKEN_BACK'] as const satisfies readonly HrAction[];
/** Everything else of a pay part is taken from the payslip, as it was then. */
const OF_A_PART: readonly string[] = ['type', 'calc', 'percentOf'];
const OF_THE_RECORD: readonly string[] = ['joiningDate', 'exitDate', 'legalGroup'];

/** What came or changed for one person, whenever it was. Of the whole company are the closings and the pay parts. */
export type SincePaid = {
  slips: readonly StoredSlip[];
  /** The months for which a run has found that too much was paid. */
  booked: readonly Date[];
  entries: readonly Pick<PricedEntry, 'componentId' | 'effectiveFrom' | 'createdAt' | 'endedOn' | 'endedAt' | 'voidedAt'>[];
  /** What was changed of a pay part, by the lines of the history about it. */
  partChanges: readonly { componentId: string; changes: unknown; createdAt: Date }[];
  typed: readonly (Pick<MonthInput, 'kind'> & { month: Date; enteredAt: Date })[];
  takenOut: readonly { month: Date; takenOutAt: Date | null }[];
  /** The changes of paid days, also those that were taken back. */
  dayChanges: readonly { date: Date; enteredAt: Date; takenBackAt: Date | null }[];
  locks: readonly { month: Date; lockedAt: Date; reopenedAt: Date | null }[];
  /** The days off that a payslip has paid before their week ended. */
  ahead: readonly { days: readonly string[]; runId: string; reviewedAt: Date | null }[];
  /** The days off that a payslip of the month after has paid. */
  paidLater: readonly string[];
  history: readonly { action: string; changes: unknown; createdAt: Date }[];
  usual: readonly { validFrom: Date }[];
};

const isSame = (a: Date | null, b: Date) => a?.getTime() === b.getTime();
export const slipOfMonth = <T extends Pick<StoredSlip, 'holdsMonth' | 'month'>>(slips: readonly T[], month: Date): T | undefined => slips.find((slip) => slip.holdsMonth && isSame(slip.month, month));

/** `oldest`: the first month of which the payslips are known. */
export function isAsPaid(person: Employment & { notPaidFrom: Date | null }, facts: SincePaid, start: Date, oldest: Date): boolean {
  const slip = slipOfMonth(facts.slips, start);
  if (!slip?.run.reviewedAt || !isFromClosed(slip)) return false;
  const month = monthOf(start);
  const before = monthsLater(start, -1);
  const isSince = sinceReview(slip);
  /** The month itself, and the one before it: its last week can end in this one. */
  const isNear = (day: Date) => day >= before && day <= month.end;

  // The last month of somebody: whoever leaves, or is not paid any more, gets the days off of its last week with it, also when that was entered later.
  if ((person.exitDate && person.exitDate <= month.end) || isSame(person.notPaidFrom, monthsLater(start, 1))) return false;
  // What a run has paid or claimed for it since says by itself that the month was another one then.
  if (facts.booked.some((one) => isSame(one, start)) || facts.slips.some(({ lines }) => lines.some((line) => line.kind === 'ARREARS' && isSame(line.month, start)))) return false;
  if (facts.dayChanges.some(({ date, enteredAt, takenBackAt }) => isNear(date) && (isSince(enteredAt) || isSince(takenBackAt)))) return false;
  if (facts.locks.some((lock) => isNear(lock.month) && (isSince(lock.lockedAt) || isSince(lock.reopenedAt)))) return false;
  if (facts.typed.some(({ kind, month: of, enteredAt }) => isNumberKind(kind) && isNear(of) && isSince(enteredAt))) return false;
  if (facts.takenOut.some(({ month: of, takenOutAt }) => isNear(of) && isSince(takenOutAt))) return false;
  if (isOtherPay(facts, month, isSince)) return false;

  // The month before that is not paid any more, or was paid later: its days off can have moved from one payslip to the other.
  const slipBefore = slipOfMonth(facts.slips, before);
  if (!slipBefore && before >= oldest && workingPeriod(person, before, monthOf(before).end)) return false;
  if (slipBefore && slipBefore.run.id !== slip.run.id && isSince(slipBefore.run.reviewedAt)) return false;
  const isPaidAheadSince = ({ days, runId, reviewedAt }: SincePaid['ahead'][number]) => runId !== slip.run.id && isSince(reviewedAt) && days.some((day) => isNear(parseDay(day)));
  if (facts.ahead.some(isPaidAheadSince)) return false;
  // Paid by the month itself and by the next one.
  if (facts.ahead.some(({ days, runId }) => runId === slip.run.id && days.some((day) => facts.paidLater.includes(day)))) return false;

  return !worksOtherDays(person, slip, month) && !facts.history.some((line) => isSince(line.createdAt) && saysOtherDays(line, facts.usual, before, month));
}

/** Whether a line of the pay that touches the month was typed, ended or taken out since, or a part of it changed. */
function isOtherPay({ entries, partChanges }: SincePaid, { end }: PayMonth, isSince: (at: Date | null) => boolean): boolean {
  // A line that starts later leaves the days before it as they were, and so does a last day after them: none is ever moved to a later day.
  const touching = entries.filter(({ effectiveFrom }) => effectiveFrom <= end);
  if (touching.some(({ createdAt, voidedAt, endedAt, endedOn }) => isSince(createdAt) || isSince(voidedAt) || (isSince(endedAt) && !!endedOn && endedOn < end))) return true;
  const own = new Set(touching.map(({ componentId }) => componentId));
  return partChanges.some(({ componentId, changes, createdAt }) => own.has(componentId) && isSince(createdAt) && (changes as HrChange[]).some(({ field }) => OF_A_PART.includes(field)));
}

/** The record gives other days of work than the payslip, about which the next run says something. */
function worksOtherDays(person: Employment, slip: StoredSlip, { start, end }: PayMonth): boolean {
  const [then, now] = [employedThen(slip), workingPeriod(person, start, end)];
  return !!now && !(isSame(now.first, then.first) && isSame(now.last, then.last));
}

/** Whether a line of the history can make the days of a month other ones. A usual shift counts for the days before the first one too. */
function saysOtherDays({ action, changes }: SincePaid['history'][number], usual: SincePaid['usual'], before: Date, { end }: PayMonth): boolean {
  const said = changes as HrChange[];
  if (action === 'EMPLOYEE_CHANGED') return said.some(({ field }) => OF_THE_RECORD.includes(field));
  if (action !== 'USUAL_SHIFT_SET' && action !== 'USUAL_SHIFT_TAKEN_BACK') return true;
  const from = said.find(({ field }) => field === 'from');
  const day = from?.to ?? from?.from;
  return !day || day <= formatDay(end) || !usual.some(({ validFrom }) => validFrom <= before);
}
