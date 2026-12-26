import type { HrPayInputKind, PayrollRunStatus, PayrollRunType } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { counted } from '../../hr-setup-list/setup-lines';
import { inWords } from '../../hr-setup/refusals';
import { inFullOf } from '../month/deductions';
import type { MonthLine } from '../month/month-lines';
import { monthInWords, monthsLater, monthText } from '../pay-months';
import { rupees } from '../statutory/covers';
import { money } from '../statutory/pay-view';

/**
 * Leaver and extra runs, beside the monthly ones: which months they pay, which deductions they take, what can be typed for them, and who
 * can have one. No database here.
 */

export type OtherType = Exclude<PayrollRunType, 'MONTHLY'>;
export const isOtherType = (type: PayrollRunType): type is OtherType => type !== 'MONTHLY';

/**
 * What is known of one month of a person, up to the month of the run. `works`: they work here in it and are paid through payroll.
 * `isHeld`: another finished run has it. `goesWith`: a difference in it belongs into a run such as this one. `isMonthlyFinished`: the
 * monthly run of the same kind is past the draft.
 */
export type MonthFacts = { month: Date; works: boolean; isHeld: boolean; goesWith: boolean; isMonthlyFinished: boolean };

/**
 * `old`: looked at again, for arrears and what was overpaid. `notPaid`: paid by this run. A leaver run pays every open month, because no
 * later run could; an extra run leaves a month to its monthly run as long as that is a draft.
 */
export function monthsOfOther(type: OtherType, months: readonly MonthFacts[]): { old: Date[]; notPaid: Date[] } {
  const oldestFirst = [...months].sort((a, b) => a.month.getTime() - b.month.getTime());
  const those = (is: (one: MonthFacts) => boolean) => oldestFirst.filter(is).map(({ month }) => month);
  return { old: those(({ isHeld, goesWith }) => isHeld && goesWith), notPaid: those(({ works, isHeld, isMonthlyFinished }) => works && !isHeld && (type === 'LEAVER' || isMonthlyFinished)) };
}

/** Pay that was too much is taken by a monthly or a leaver run. */
export const takesOverpaid = (type: PayrollRunType): boolean => type !== 'EXTRA';
/** The professional tax of an extra run comes with the monthly one. A leaver run takes all that is open, on the oldest payslip with pay. */
export const takesProfessionalTax = (type: PayrollRunType): boolean => type !== 'EXTRA';

/** For the plan of an advance in a last pay: no later one comes, so neither the first month nor a skipped one counts. The cut of a month still does. */
export const planForLastPay = <P extends { firstCut: Date; skipped: readonly Date[] }>(plan: P, month: Date): P => ({ ...plan, firstCut: month, skipped: [] });

/** Whatever else is asked of an extra run waits for the next monthly one. What is owed already is no line here: its row waits, and a rest would be owed twice. The welfare fund is only on the payslip of a December that nobody else pays. */
export function takeInExtra(deductions: readonly MonthLine[]): MonthLine[] {
  const inFull = inFullOf(deductions).filter(({ kind }) => kind !== 'PROFESSIONAL_TAX');
  const waits = deductions.filter((line) => !inFull.includes(line) && line.kind !== 'PROFESSIONAL_TAX' && !line.owedId);
  return [...inFull, ...waits.map((line): MonthLine => ({ ...line, amount: new Prisma.Decimal(0), detail: { of: 'CUT', asked: money(line.amount), left: money(line.amount), percent: null } }))];
}

/** Numbers for the unused leave. The last two only when no day was worked in the months that count. */
export const LEAVE_NUMBERS = ['LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY'] as const satisfies readonly HrPayInputKind[];
const FOR_ANY_RUN = ['EARNING', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER'] as const satisfies readonly HrPayInputKind[];
export type RunInputKind = (typeof LEAVE_NUMBERS)[number] | (typeof FOR_ANY_RUN)[number] | 'NOTICE_PAY' | 'GRATUITY';

/** What can be typed for such a run. `withLeave`: unused leave can still be open. */
export function takesOf(type: OtherType, { withLeave }: { withLeave: boolean }): RunInputKind[] {
  if (type === 'EXTRA') return [...FOR_ANY_RUN];
  return [...(withLeave ? LEAVE_NUMBERS : []), 'NOTICE_PAY', 'GRATUITY', ...FOR_ANY_RUN];
}

/** The most days that somebody can have worked in one month. */
const DAYS_OF_A_MONTH = 31;
/** What is wrong with a number of the unused leave, or null. `most`: the days of the months that count. `left`: by the leave here, null while it is not in use. */
export function wrongLeaveNumber(kind: 'LEAVE_DAYS' | 'DAYS_WORKED' | 'EARLIER_DAYS', number: Prisma.Decimal, { most, left }: { most: number; left: Prisma.Decimal | null }): string | null {
  if (kind !== 'LEAVE_DAYS') {
    const [least, highest] = kind === 'DAYS_WORKED' ? [0, most] : [0.5, DAYS_OF_A_MONTH];
    return number.gte(least) && number.lte(highest) && number.times(2).isInteger() ? null : `Type ${least} to ${counted(highest, 'day', 'days')}, whole or half.`;
  }
  if (left && number.gt(left)) return `At most ${counted(left.toNumber(), 'day', 'days')} of earned leave ${left.eq(1) ? 'is' : 'are'} left.`;
  return number.gte(0) && number.lte(365) ? null : 'Type 0 to 365 days.';
}

export type Refusal = { status: 400 | 403 | 409; code?: string; field?: string; text: string };
type Leaving = { name: string; lastDay: Date | null };

/** Why nobody can start a leaver run for this person now, or null. `today`: of the company. */
export function whyNoLeaverRun({ name, lastDay }: Leaving, firstMonth: Date, today: Date): Refusal | null {
  if (!lastDay) return { status: 409, code: 'NO_LAST_DAY', text: `${name} has no last working day. Enter it on the tab Job history first.` };
  if (lastDay < firstMonth) return { status: 409, code: 'BEFORE_START', text: `${name} left before the new payroll began in ${monthInWords(firstMonth)}. Pay the rest outside of it.` };
  // From the first day of that month on: then its pay is known.
  if (today < monthsLater(lastDay, 0)) return { status: 409, code: 'TOO_EARLY', text: `The last working day is ${inWords(lastDay)}. Make this run in ${monthInWords(lastDay)}.` };
  return null;
}

/** Why there is no extra run for this month, or null. */
export function whyNoExtraRun(month: Date, firstMonth: Date, today: Date): Refusal | null {
  const last = monthsLater(today, 0);
  if (month >= firstMonth && month <= last) return null;
  if (last < firstMonth) return { status: 400, field: 'month', text: `The new payroll begins in ${monthInWords(firstMonth)}. There is no extra run before that.` };
  const span = firstMonth < last ? `${monthInWords(firstMonth)} to ${monthInWords(last)}` : monthInWords(firstMonth);
  return { status: 400, field: 'month', text: `Choose ${firstMonth < last ? 'a month from ' : ''}${span}.` };
}

export type Person = { id: string; name: string; isHidden: boolean; /** A run of the Owner has a month that the last pay goes by, or the month of the extra run. */ isWithOwner: boolean };
/**
 * Whose the run is. A last pay that rests on a month of the Owner's is the Owner's, also of somebody who is shown again: from it others
 * could work out the pay of that month; from an extra run for such a month they could do it by its PF. `asked`: whether the Owner wants one for the people whose pay is hidden. Only with EXTRA.
 */
export function ownerOf(type: OtherType, people: readonly Person[], { isOwner, asked, month }: { isOwner: boolean; asked: boolean; month: Date }): { ownerOnly: boolean } | Refusal {
  if (asked && !isOwner) return { status: 403, code: 'OWNER_ONLY', text: 'Only the Owner makes a run for people whose pay is hidden.' };
  const hidden = people.some(({ isHidden }) => isHidden);
  if (hidden && !isOwner) return { status: 403, code: 'PAY_HIDDEN', text: 'Only the Owner sees this pay.' };
  if (type === 'LEAVER') {
    const isOwners = hidden || people.some(({ isWithOwner }) => isWithOwner);
    return isOwners && !isOwner ? { status: 403, code: 'OWNER_ONLY', text: 'The Owner has a month that this last pay needs. Ask the Owner to make the run.' } : { ownerOnly: isOwners };
  }
  // Shown again, somebody can still be in one of the Owner's: for a month that a run of the Owner has.
  if (asked) return people.every(({ isHidden, isWithOwner }) => isHidden || isWithOwner) ? { ownerOnly: true } : MIXED;
  if (hidden) return MIXED;
  const withOwner = people.find(({ isWithOwner }) => isWithOwner);
  if (!withOwner) return { ownerOnly: false };
  // The first sentence is the one of what is typed for such a month.
  return { status: 409, code: 'NOT_IN_RUN', text: `The Owner has ${monthInWords(month)} of ${withOwner.name}.${isOwner ? ' Make this run for people whose pay is hidden.' : ''}` };
}
const MIXED: Refusal = { status: 409, code: 'MIXED_PAY', text: 'People whose pay is hidden need an extra run of their own.' };

type StoredRun = { id: string; status: PayrollRunStatus; ownerOnly: boolean };
/**
 * What another last working day does to the leaver runs that were made for the old one: their drafts go, and one in review or approved
 * stops it. A paid one stays, and so does what it paid. `seesOwners`: whether the reader may know of a run of the Owner's.
 */
export function forAnotherLastDay({ name }: { name: string }, runs: readonly StoredRun[], seesOwners: boolean): { drafts: string[] } | Refusal {
  const inTheWay = runs.find(({ status }) => status === 'REVIEW' || status === 'APPROVED');
  if (!inTheWay) return { drafts: runs.filter(({ status }) => status === 'DRAFT').map(({ id }) => id) };
  const text = inTheWay.ownerOnly && !seesOwners
    ? 'The last working day cannot change at the moment. Ask the Owner.'
    : `The leaver run of ${name} is ${inTheWay.status === 'REVIEW' ? 'in review' : 'approved'}. Send it back to draft first.`;
  return { status: 409, code: 'RUN_NOT_DRAFT', text };
}

/** Why a leaver run does not fit the record any more, or null. */
export function lastDayChanged({ name, exitDate }: { name: string; exitDate: Date | null }, madeFor: Date): string | null {
  if (exitDate?.getTime() === madeFor.getTime()) return null;
  return `${exitDate ? `The last working day of ${name} is ${inWords(exitDate)} now` : `${name} has no last working day any more`}, and this run was made for ${inWords(madeFor)}. Delete it${exitDate ? ', and start another one' : ''}.`;
}

/** Why a run cannot be deleted, or null. */
export function whyNotDelete({ type, status }: { type: PayrollRunType; status: PayrollRunStatus }): Refusal | null {
  if (!isOtherType(type)) return { status: 409, code: 'MONTHLY_STAYS', text: 'A monthly run cannot be deleted. Calculate it again, or leave people out.' };
  return status === 'DRAFT' ? null : { status: 409, code: 'RUN_NOT_DRAFT', text: 'Only a draft can be deleted.' };
}

/** For the approval: the leave can have become less since the review. */
export const leaveChanged = (left: Prisma.Decimal, days: Prisma.Decimal): Refusal =>
  ({ status: 409, code: 'LEAVE_CHANGED', text: `Only ${counted(left.toNumber(), 'day', 'days')} of earned leave ${left.eq(1) ? 'is' : 'are'} left now, and this run pays ${days}. Send it back and put the days right.` });

export type OtherPoint = { code: 'LEFT_OWED' | 'PAID_ELSEWHERE' | 'LEAVE_PAID_BEFORE'; text: string; link: string };
/** What a last pay leaves open of a debt. `what`: "the advance", "what was overpaid in November 2026", "Damage". */
export const leftOwed = (what: string, left: Prisma.Decimal): OtherPoint =>
  ({ code: 'LEFT_OWED', text: `${rupees(left)} of ${what} is left. It is not taken from this pay: collect it, and record it on the page Advances.`, link: '/hr/advances' });
/** The same in an extra run, for somebody whose last month it is. */
export const leftForLeaver = (what: string, left: Prisma.Decimal): OtherPoint =>
  ({ code: 'LEFT_OWED', text: `${rupees(left)} of ${what} is left. An extra run does not take it: the leaver run does.`, link: '/hr/advances' });
/** Never about a run that the reader may not know of. */
export const paidElsewhere = ({ id, type, ownerOnly, month, reviewedOn }: { id: string; type: PayrollRunType; ownerOnly: boolean; month: Date; reviewedOn: Date }): OtherPoint =>
  ({ code: 'PAID_ELSEWHERE', text: `Is also in the ${runInWords({ type, month })} that was sent for review on ${inWords(reviewedOn)}.`, link: type === 'MONTHLY' && !ownerOnly ? `/hr/payroll/runs/${monthText(month)}` : `/hr/payroll/runs/${id}` });
export const leavePaidBefore = ({ id, month, days }: { id: string; month: Date; days: Prisma.Decimal }): OtherPoint =>
  ({ code: 'LEAVE_PAID_BEFORE', text: `${counted(days.toNumber(), 'day', 'days')} of leave ${days.eq(1) ? 'was' : 'were'} already paid with the leaver run of ${monthInWords(month)}.`, link: `/hr/payroll/runs/${id}` });

const NAMES: Record<PayrollRunType, string> = { MONTHLY: 'payroll', LEAVER: 'leaver run', EXTRA: 'extra run' };
/** "extra run of January 2027" */
export const runInWords = ({ type, month }: { type: PayrollRunType; month: Date }): string => `${NAMES[type]} of ${monthInWords(month)}`;

/** For somebody who leaves in the month of a monthly run, which asks about none of these. */
export const NOT_IN_MONTHLY_RUN = 'Unused leave, notice pay and gratuity are not in this run: make a leaver run for them.';
export const leaverRunLink = (employeeId: string): string => `/hr/payroll?leaver=${employeeId}`;

/** So long after the last day somebody is still named. */
const NAMED_FOR = 12;
/** `hasOpenMonth`: one of the last 12 that no run has paid. `hasLeaverRun`: a finished one for this last day. */
export type LeaverFacts = { id: string; name: string; lastDay: Date; due: Date; isPaidHere: boolean; hasOpenMonth: boolean; hasLeaverRun: boolean };

/** Whose last pay needs somebody, the one that is due first at the top. `payOpen`: false when only leave, notice pay or gratuity can be open. */
export function lastPays(people: readonly LeaverFacts[], firstMonth: Date, today: Date): { id: string; name: string; lastDay: Date; due: Date; payOpen: boolean }[] {
  const since = monthsLater(today, -NAMED_FOR);
  return people
    .filter(({ lastDay, isPaidHere, hasOpenMonth, hasLeaverRun }) => isPaidHere && lastDay <= today && lastDay >= firstMonth && lastDay >= since && (hasOpenMonth || !hasLeaverRun))
    .map(({ id, name, lastDay, due, hasOpenMonth }) => ({ id, name, lastDay, due, payOpen: hasOpenMonth }))
    .sort((a, b) => a.due.getTime() - b.due.getTime() || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}
