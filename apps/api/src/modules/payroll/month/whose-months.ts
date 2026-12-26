import type { Employment } from '../../hr-setup/roster-day';
import { monthOf, type PayMonth } from '../month-pay';
import { dayAfter, dayBefore } from '../pay-lines';
import { monthsLater } from '../pay-months';
import { belongs, isLastWay, isOwners, type WhoseMonth } from '../run/whose-month';
import { later } from '../statutory/covers';
import { isPaidIn } from '../statutory/professional-tax';
import { MONTHS_BACK } from './finished';
import type { Span } from './month-lines';

/** Which months a monthly run settles for a person beside its own. No database here. A month is its first day. */

/** A month that a finished payslip holds, with the run of it. `isLater`: sent for review after the run that is asked about. */
export type HeldMonth = { month: Date; runId: string; ownerOnly: boolean; isLater?: boolean };
export type FinishedRun = { id: string; month: Date; ownerOnly: boolean };
/** `id`: null for a run that is not made yet. */
export type RunScope = { id: string | null; month: PayMonth; ownerOnly: boolean };

/** What decides it. Runs, payslips and months are those of other runs than the one that is asked about. */
export type LookedBack = Employment & {
  /** The first of the month from which on the payroll does not pay this person. */
  notPaidFrom: Date | null;
  /** Of the month of the run. */
  whose: WhoseMonth;
  held: readonly HeldMonth[];
  /** The months for which drafts of the Owner's keep a place for this person. */
  ownersDrafts: readonly Date[];
  /** The month in which somebody without a joining day was added here. Null for everybody else. */
  addedIn: Date | null;
};
export type LookedBackCompany = { firstMonth: Date; finishedRuns: readonly FinishedRun[] };

const isSame = (a: Date, b: Date) => a.getTime() === b.getTime();

/** Whether a run looks again at a month that is held: what comes of a run of the Owner's stays with the Owner, whatever is shown later. */
export const goesWith = ({ ownerOnly }: Pick<HeldMonth, 'ownerOnly'>, isHidden: boolean, run: Pick<RunScope, 'ownerOnly'>): boolean =>
  (ownerOnly ? run.ownerOnly : run.ownerOnly === isHidden);

/** Whose a month is that no finished run holds, and whether the monthly run that should have had it is finished without the person. */
export function openMonth({ whose: { isHidden }, ownersDrafts }: Pick<LookedBack, 'whose' | 'ownersDrafts'>, { finishedRuns }: Pick<LookedBackCompany, 'finishedRuns'>, month: Date): { isOwners: boolean; isMissed: boolean } {
  const isFinished = (ownerOnly: boolean) => finishedRuns.some((run) => run.ownerOnly === ownerOnly && isSame(run.month, month));
  // Where a draft of the Owner's keeps the place, that one still pays the month.
  const isOwn = isOwners({ isHidden, taken: undefined, isLastWay: isLastWay({ isHidden, inOwnersDraft: ownersDrafts.some((one) => isSame(one, month)), isHrFinished: isFinished(false) }) });
  return { isOwners: isOwn, isMissed: isFinished(isOwn) };
}

/**
 * The month of the next run that looks at this person after a month: no run holds it, and its own run is still to come. One whose run is
 * finished without them is paid by that run too. `held`: the months that finished runs hold.
 */
export function nextRunAfter(person: Pick<LookedBack, 'whose' | 'ownersDrafts'>, company: Pick<LookedBackCompany, 'finishedRuns'>, held: readonly Date[], month: Date): Date {
  let next = monthsLater(month, 1);
  while (held.some((one) => isSame(one, next)) || openMonth(person, company, next).isMissed) next = monthsLater(next, 1);
  return next;
}

/** Whether the payroll owes a month to the person: they work here in it, and are paid through payroll. */
export const isOwedIn = (person: Pick<LookedBack, 'addedIn' | 'notPaidFrom'> & Employment, month: Date): boolean => isPaidIn(person, monthOf(month)) && !(person.addedIn && month < person.addedIn);

/**
 * `old`: held by a finished run, and worked out again. `notPaid`: no run has paid it, although its own is finished, so this one does.
 * Both have the oldest first. `isOwn`: the month of the run itself belongs to this run. Every other month is the business of another run,
 * such as one whose own run is still a draft.
 */
export function monthsOf(person: LookedBack, company: LookedBackCompany, run: RunScope): { old: HeldMonth[]; notPaid: Date[]; isOwn: boolean } {
  const [old, notPaid]: [HeldMonth[], Date[]] = [[], []];
  const { start } = run.month;
  for (let month = later(company.firstMonth, monthsLater(start, -MONTHS_BACK)); month < start; month = monthsLater(month, 1)) {
    const held = person.held.find((one) => isSame(one.month, month));
    if (held) {
      // Of a later run this one knows only that the month is paid there.
      if (!held.isLater && goesWith(held, person.whose.isHidden, run)) old.push(held);
      continue;
    }
    const open = openMonth(person, company, month);
    if (open.isMissed && open.isOwners === run.ownerOnly && isOwedIn(person, month)) notPaid.push(month);
  }
  return { old, notPaid, isOwn: belongs(person.whose, run) };
}

/**
 * Days about which nobody has said whether they were worked. `left`: the last working day, which was taken back on `backOn`. Null: the
 * person was marked as not paid through payroll until then.
 */
export type Away = { from: Date; to: Date; left: Date | null; backOn: Date };
/** `backOn`: the calendar day of the company. */
type LastDayBack = { day: Date; backOn: Date };
/** `from`: the first of the month from which on the person was not paid through payroll. */
type MarkBack = { from: Date; backOn: Date };

/** The days between a last working day and the day it was taken back, and the months of a mark that was taken away or moved to a later month. */
export function awayDays(lastDays: readonly LastDayBack[], marks: readonly MarkBack[]): Away[] {
  const away = [
    ...lastDays.map(({ day, backOn }): Away => ({ from: dayAfter(day), to: dayBefore(backOn), left: day, backOn })),
    // The mark counts by month, so one that is put right within its first month asks nothing.
    ...marks.map(({ from, backOn }): Away => ({ from, to: dayBefore(monthsLater(backOn, 0)), left: null, backOn })),
  ];
  return away.filter(({ from, to }) => from <= to);
}

/** The days of a month on which somebody works here by the record of now, and was away. Null: none. `about`: the first reason. */
export function awayIn(away: readonly Away[], { first, last }: Span): { days: Date[]; about: Away } | null {
  const touching = away.filter(({ from, to }) => from <= last && to >= first).sort((a, b) => a.from.getTime() - b.from.getTime());
  if (!touching.length) return null;
  const days: Date[] = [];
  for (let day = first; day <= last; day = dayAfter(day)) if (touching.some(({ from, to }) => from <= day && day <= to)) days.push(day);
  return { days, about: touching[0] };
}
