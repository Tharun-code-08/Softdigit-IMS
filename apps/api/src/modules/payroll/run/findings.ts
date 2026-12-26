import { Prisma } from '@prisma/client';
import type { BooksPoint } from '../books/payroll-books.service';
import { idempotencyFingerprint } from '../../../common/utils/idempotency';
import type { AccountLine } from '../../employees/bank-accounts';
import type { Named } from '../../hr-setup-list/setup-facts';
import { counted, names } from '../../hr-setup-list/setup-lines';
import { inWords } from '../../hr-setup/refusals';
import type { Span } from '../month/month-lines';
import { type Note, type ShownNote, shownNotes } from '../month/month-notes';
import { type Problem, type ProblemCode, runPage } from '../month/person-month';
import type { Employment, PayMonth } from '../month-pay';
import { dayAfter, dayBefore, daysInclusive, formatDay, parseDay } from '../pay-lines';
import { monthInWords } from '../pay-months';
import { rupees } from '../statutory/covers';
import { money } from '../statutory/pay-view';
import { HOURS_OF_A_MONTH } from '../statutory/wages';
import { causesOf, detailOf, firstCauses, isBigChange, netOf, type SlipLine } from './compare';
import { leaverRunLink, NOT_IN_MONTHLY_RUN } from './other-runs';
import type { Shared } from './shared-numbers';

/** What has to be put right before a run is sent for review, and what somebody has to look at. No database here. */

/** In the order in which the page shows them. */
const LOOK_AT = [
  'LEFT_OUT', 'MISSED_MONTH', 'EMPLOYED_CHANGED', 'ARREARS_TWICE', 'TOO_FAR_BACK',
  'NET_CHANGED', 'JOINED', 'LEFT', 'PAY_GAP', 'NO_BANK', 'NEW_BANK', 'SAME_ACCOUNT', 'SAME_PHONE', 'SAME_ID', 'FEW_HOURS', 'ONLY_FREE_DAYS', 'DAY_OFF_BEFORE', 'NO_SHIFT_DAYS', 'NEVER_CHECKED_IN',
  'LEFT_OWED', 'PAID_ELSEWHERE', 'LEAVE_PAID_BEFORE',
  'COVER_CHANGED', 'OVER_HALF', 'HELD', 'INCOME_TAX_LIKELY', 'NO_PAN', 'PT_MOVED', 'PT_OVER_LIMIT', 'PT_WITH_OWNER',
] as const;
type LookAt = (typeof LOOK_AT)[number];
export type FindingCode = ProblemCode | 'NEGATIVE_NET' | 'MONTH_CLOSE_OFF' | LookAt | BooksPoint['code'];

/** `hash`: a yes counts only for the point with the same one, so for what was shown. Without a person: about the company or its books. `link` null: no page of HR puts it right. */
export type Finding = { code: FindingCode; employeeId: string | null; name: string | null; text: string; link: string | null; hash: string };

/** What the reader may know. `facts`: who is in ESI, as the Owner and HR do. `numbers`: bank and ID numbers. `attendance`: who checks in, as whoever may change staff records does. `owner`: the runs of the Owner's. */
export type Reader = { owner: boolean; facts: boolean; numbers: boolean; attendance: boolean };

export type CheckedPerson = Named & Employment & {
  /** Why there is no payslip. */
  problem: Problem | null;
  /** Of the payslip; null without one. */
  lines: SlipLine[] | null;
  notes: Note[];
  /** Where a decision is there and the server proposes another one for this month. */
  openCovers: ('PF' | 'ESI')[];
  /** All payslips of the month before together. MISSING: a finished run of that month has none, although the person was to be paid. Null: nothing to compare with. */
  before: SlipLine[] | 'MISSING' | null;
  /** Holidays of the home shop on the days on which the person works here in the month. */
  holidays: number;
  hasAccount: boolean;
  /** As newAccounts gives them. */
  newAccounts: Pick<AccountLine, 'id' | 'way' | 'validFrom'>[];
  shared: Shared[];
  /** Has to check in by phone, in a shop that had attendance before this month, and has never done it. */
  neverCheckedIn: boolean;
  /** What holds the salary: the input, the month for which it was typed, and the page of that month. Null: nobody has held it. */
  hold: { id: string; month: Date; link: string } | null;
  /** In a leaver or an extra run. */
  isOtherRun?: boolean;
  /** A finished leaver run for the last working day. */
  hasLeaverRun?: boolean;
};

/** `values`: what the text leaves out of what the point is about. `ids`: whom or what it names. Never a bank, ID or phone number: it could be worked out from the hash. */
type Point<C extends FindingCode> = Pick<Finding, 'text' | 'link'> & { code: C; values?: string[]; ids?: string[] };

const findingOf = ({ id: employeeId, name }: Named, { code, text, link, values = [], ids = [] }: Point<FindingCode>): Finding =>
  ({ code, employeeId, name, text, link, hash: idempotencyFingerprint({ code, employeeId, text, values, ids: [...ids].sort() }) });

/** What stops the entry of the run in the books. It is about nobody. */
export const aboutBooks = ({ code, text, link }: BooksPoint): Finding => ({ code, employeeId: null, name: null, text, link, hash: idempotencyFingerprint({ code, text }) });

/** Days of the month are not closed, and nobody can close them. */
export const monthCloseOff = (): Finding => {
  const [code, text] = ['MONTH_CLOSE_OFF' as const, 'The days of this month come from attendance, and some are not closed yet, but month close is switched off. Ask SoftDigit to switch it on.'];
  return { code, employeeId: null, name: 'Your company', text, link: null, hash: idempotencyFingerprint({ code, text }) };
};

export function findingsOf(person: CheckedPerson, month: PayMonth, reader: Reader): { mustFix: Finding[]; lookAt: Finding[] } {
  const notes = shownNotes(person.notes, reader.facts, reader.owner);
  const lookAt = [...lookAtOf(person, month), ...notes.flatMap(pointOf)].filter(({ code }) => isFor(reader, code)).sort((a, b) => LOOK_AT.indexOf(a.code) - LOOK_AT.indexOf(b.code));
  const findings = (points: readonly Point<FindingCode>[]) => points.map((point) => findingOf(person, point));
  return { mustFix: findings(mustFixOf(person, notes, month, reader)), lookAt: findings(lookAt) };
}

/** What a run says about somebody who has no payslip in it. */
export const notesFor = (person: Named, notes: readonly Note[], { facts, owner }: Reader): Finding[] => shownNotes(notes, facts, owner).flatMap(pointOf).map((point) => findingOf(person, point));

/** What a run says of somebody who has nothing but arrears in it, when their salary is held. */
export const heldArrears = (person: Named, hold: NonNullable<CheckedPerson['hold']>, month: PayMonth): Finding => findingOf(person, held(hold, month));

/** Those that nobody has said yes to as they are now. */
export function notConfirmed<P extends Pick<Finding, 'hash'>>(lookAt: readonly P[], confirmed: readonly Pick<Finding, 'hash'>[]): P[] {
  const hashes = new Set(confirmed.map(({ hash }) => hash));
  return lookAt.filter(({ hash }) => !hashes.has(hash));
}

/** Somebody who has no payslip in this run, because the last working day was entered after a review. `days`: how many the payslip of `paid` counts, null when it does not say it. */
export function leftAfterReview(person: Named, lastDay: Date, paid: { month: Date; days: number | null }): Finding {
  const counts = paid.days === null ? '' : ` That payslip counts ${counted(paid.days, 'day', 'days')}.`;
  const text = `${lastDayIs(lastDay)}, entered after the payroll of ${monthInWords(paid.month)} was sent for review.${counts}`;
  return findingOf(person, { code: 'LEFT', text: `${text} ${NOT_IN_MONTHLY_RUN}`, link: leaverRunLink(person.id) });
}

const OF_NUMBERS: readonly LookAt[] = ['NO_BANK', 'NEW_BANK', 'SAME_ACCOUNT', 'SAME_ID', 'NO_PAN'];
const isFor = ({ numbers, attendance }: Reader, code: LookAt): boolean => (code === 'NEVER_CHECKED_IN' ? attendance : numbers || !OF_NUMBERS.includes(code));

const recordOf = ({ id }: Named) => `/hr/employees/${id}`;
const tabOf = (person: Named, tab: 'job' | 'salary' | 'bank' | 'login') => `${recordOf(person)}?tab=${tab}`;
const lastDayIs = (day: Date) => `Last working day: ${inWords(day)}`;

function mustFixOf(person: CheckedPerson, notes: readonly ShownNote[], month: PayMonth, reader: Reader): Point<FindingCode>[] {
  const { problem, openCovers, name } = person;
  const points: Point<FindingCode>[] = [...(problem ? [problem] : []), ...notes.filter(({ code }) => code === 'NEGATIVE_NET')];
  const ask = (text: string) => points.push({ code: 'NOT_DECIDED', text, link: tabOf(person, 'salary') });
  if (openCovers.length && reader.facts) ask(`${openCovers.join(' and ')} can change in ${monthInWords(month.start)}. Say on the tab Salary what holds.`);
  // The same sentence as for somebody about whom nothing is decided yet, and only once.
  else if (openCovers.length && problem?.code !== 'NOT_DECIDED') ask(`Something about ${name} is not decided yet. The Owner and HR see what it is.`);
  return points;
}

const pointOf = ({ code, text, link }: ShownNote): Point<LookAt>[] => (code === 'NEGATIVE_NET' ? [] : [{ code, text, link }]);

function lookAtOf(person: CheckedPerson, month: PayMonth): Point<LookAt>[] {
  const { exitDate, hasAccount, newAccounts, shared, lines } = person;
  const [bank, monthBefore] = [tabOf(person, 'bank'), monthInWords(dayBefore(month.start))];
  const points: Point<LookAt>[] = [...joined(person, month, monthBefore)];
  if (exitDate && isIn(month, exitDate)) points.push(person.isOtherRun || person.hasLeaverRun ? { code: 'LEFT', text: `${lastDayIs(exitDate)}.`, link: tabOf(person, 'job') } : { code: 'LEFT', text: `${lastDayIs(exitDate)}. ${NOT_IN_MONTHLY_RUN}`, link: leaverRunLink(person.id) });
  if (!hasAccount) points.push({ code: 'NO_BANK', text: 'No bank account and no UPI ID.', link: bank });
  for (const { id, way, validFrom } of newAccounts) {
    points.push({ code: 'NEW_BANK', text: `A new ${way === 'BANK' ? 'bank account' : 'UPI ID'} counts since ${inWords(validFrom!)}.`, link: bank, ids: [id] });
  }
  for (const { code, what, with: others } of shared) {
    points.push({ code, text: `Has the same ${what} as ${names(others)}.`, link: code === 'SAME_ACCOUNT' ? bank : recordOf(person), ids: others.map(({ id }) => id) });
  }
  if (lines) return [...points, ...onPayslip(person, lines, month, monthBefore)];
  // A payslip of such a run can have nothing but a bonus or the leave.
  return person.isOtherRun && person.hold ? [...points, held(person.hold, month)] : points;
}

const isIn = ({ start, end }: PayMonth, day: Date) => day >= start && day <= end;

function joined(person: CheckedPerson, month: PayMonth, monthBefore: string): Point<'JOINED'>[] {
  const { joiningDate, before } = person;
  const point = (text: string): Point<'JOINED'>[] => [{ code: 'JOINED', text, link: recordOf(person) }];
  if (joiningDate && isIn(month, joiningDate)) return point(`Joined on ${inWords(joiningDate)}.`);
  if (before !== 'MISSING') return [];
  return point(joiningDate ? `Works here since ${inWords(joiningDate)}, and was not in the payroll of ${monthBefore}.` : `Was not in the payroll of ${monthBefore}.`);
}

/** Whoever works here on fewer days is asked about neither free days nor check-ins. */
const FEW_DAYS = 7;

/** What the lines of the payslip say. At least one of them is of the pay, or there would be a problem and no payslip. */
function onPayslip(person: CheckedPerson, lines: readonly SlipLine[], month: PayMonth, monthBefore: string): Point<LookAt>[] {
  const { employed } = (detailOf(lines, 'MONTH') ?? detailOf(lines, 'HOURS'))!;
  const span: Span = { first: parseDay(employed.from), last: parseDay(employed.to) };
  const days = daysInclusive(span.first, span.last);
  const inputs = runPage(person, month, 'Inputs');
  const points: Point<LookAt>[] = [];

  const { before } = person;
  if (before && before !== 'MISSING') {
    const [was, is] = [netOf(before), netOf(lines)];
    if (isBigChange(was, is)) {
      const causes = causesOf(before, lines, `in ${monthBefore}`);
      const text = [`${rupees(is)} in place of ${rupees(was)} in ${monthBefore}`, ...firstCauses(causes)].join('. ');
      points.push({ code: 'NET_CHANGED', text: `${text}.`, link: runPage(person, month, 'Payslips'), values: [money(was), money(is), ...causes] });
    }
  }
  const gaps = gapsOf(lines, span);
  if (gaps.length) {
    const without = gaps.reduce((sum, { first, last }) => sum + daysInclusive(first, last), 0);
    const values = gaps.map(({ first, last }) => `${formatDay(first)} ${formatDay(last)}`);
    points.push({ code: 'PAY_GAP', text: `No pay is set for ${without} of ${counted(days, 'day', 'days')}.`, link: tabOf(person, 'salary'), values });
  }
  points.push(...fewHours(lines, days, month, inputs), ...onlyFreeDays(lines, days, person.holidays, inputs));
  // The reason is not for everybody who reads this. Another hold needs another yes.
  if (person.hold) points.push(held(person.hold, month));
  if (person.neverCheckedIn && days >= FEW_DAYS) points.push({ code: 'NEVER_CHECKED_IN', text: 'Has never checked in by phone.', link: tabOf(person, 'login') });
  return points;
}

/** Somebody gets one payment from a run, so the hold of a month that is paid late stops all of it. */
function held({ id, month: of, link }: NonNullable<CheckedPerson['hold']>, month: PayMonth): Point<'HELD'> {
  const text = isIn(month, of) ? 'The salary will be held: it is not paid' : `The salary will be held with that of ${monthInWords(of)}: nothing of it is paid`;
  return { code: 'HELD', text: `${text} until somebody releases it.`, link, ids: [id] };
}

/** Days in a row on which the person works here and nothing is paid. */
function gapsOf(lines: readonly SlipLine[], { first, last }: Span): Span[] {
  const paid = lines.flatMap(({ detail }) => (detail && 'amounts' in detail ? detail.amounts : []));
  const gaps: Span[] = [];
  for (let day = first; day <= last; day = dayAfter(day)) {
    const text = formatDay(day);
    if (paid.some(({ from, to }) => from <= text && text <= to)) continue;
    const before = gaps.at(-1);
    if (before?.last.getTime() === dayBefore(day).getTime()) before.last = day;
    else gaps.push({ first: day, last: day });
  }
  return gaps;
}

/** Extra time of somebody paid by the month costs the pay divided by the normal hours, so with too few of them it is too dear. */
function fewHours(lines: readonly SlipLine[], days: number, month: PayMonth, link: string): Point<'FEW_HOURS'>[] {
  const [perMonth, extra] = [detailOf(lines, 'MONTH'), lines.find(({ detail }) => detail?.of === 'EXTRA')];
  if (!perMonth || extra?.detail?.of !== 'EXTRA') return [];
  const { hours, extraHours } = extra.detail;
  // Half of the hours of a full month, for the part of the month that is paid.
  const half = new Prisma.Decimal(days).minus(perMonth.unpaidDays).times(HOURS_OF_A_MONTH).div(2 * month.days);
  if (half.lte(hours)) return [];
  const [normal, more] = [counted(Number(hours), 'normal hour is', 'normal hours are'), counted(Number(extraHours), 'extra hour costs', 'extra hours cost')];
  const text = `Only ${normal} ${extra.detail.closed ? 'in the closed month' : 'typed'}, less than half of a full month, so the ${more} ${rupees(extra.amount)}.`;
  return [{ code: 'FEW_HOURS', text, link, values: [hours, extraHours, money(extra.amount)] }];
}

/** Somebody who was away for the whole month without pay would still be paid for the days off in it. */
function onlyFreeDays(lines: readonly SlipLine[], days: number, holidays: number, link: string): Point<'ONLY_FREE_DAYS'>[] {
  const [perMonth, perHour] = [detailOf(lines, 'MONTH'), detailOf(lines, 'HOURS')];
  const point = (text: string): Point<'ONLY_FREE_DAYS'>[] => [{ code: 'ONLY_FREE_DAYS', text, link, values: [perMonth?.unpaidDays, perHour?.hours, perHour?.freeDays].map((number) => number ?? '') }];
  if (perMonth) {
    const unpaid = Number(perMonth.unpaidDays);
    const paid = days - unpaid;
    if (!unpaid || days < FEW_DAYS || paid <= 0 || paid > Math.ceil(days / 7) + holidays) return [];
    return point(`${unpaid} of ${days} days are unpaid, so only days off and holidays are paid. Was this leave agreed? ${perMonth.closed ? 'Absent without leave: the days have to be closed as absent.' : `Absent without leave: type all ${days} days.`}`);
  }
  const [hours, freeDays] = [Number(perHour!.hours), Number(perHour!.freeDays)];
  return hours || !freeDays ? [] : point(`${perHour!.closed ? 'There are no hours in the closed month' : 'No hours are typed'}, so only ${counted(freeDays, 'free day is', 'free days are')} paid.`);
}
