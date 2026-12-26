import { Prisma } from '@prisma/client';
import { inWords } from '../../hr-setup/refusals';
import { counted } from '../../hr-setup-list/setup-lines';
import { monthOf, type PayMonth } from '../month-pay';
import type { PricedEntry } from '../pay-amounts';
import { dayAfter, formatDay } from '../pay-lines';
import { monthInWords, monthsLater, monthText } from '../pay-months';
import { later, rupees } from '../statutory/covers';
import { MONTHS_BACK, plusMissed, takenFor } from './finished';
import type { LineDetail, MonthLine, Span } from './month-lines';
import type { Note } from './month-notes';
import { type Booked, employedThen, isFromClosed, type OldMonth, oldMonthOf, oldMonthProblem, settle, type StoredSlip } from './old-month';
import { type Before, type Earned, employedIn, type MonthCompany, type MonthDays, monthEarnings, type MonthPerson, type PersonMonth, type Problem, ptIncomeOf, runPage, slipOf, taxableOf, TYPED_DAYS, worksOf } from './person-month';
import type { Statutory } from './statutory';
import type { MonthInput } from './typed-inputs';
import { type Away, awayIn, type HeldMonth, isOwedIn, type LookedBack, type LookedBackCompany, monthsOf, type RunScope } from './whose-months';

/** What a monthly run brings one person: a payslip for its own month and one for each month that no run has paid, with what earlier months still bring. No database here. */

export type RunInput = MonthInput & { month: Date; reason: string };
/** A person as in a single month, with everything of the months that are looked at again. `slips`, `booked`: of other finished runs. */
export type RunPerson = MonthPerson & LookedBack & {
  /** What is typed for each of these months and was not taken out. */
  typed: readonly RunInput[];
  /** Everything that was ever typed for the pay, also what was taken out. */
  entries: readonly PricedEntry[];
  slips: readonly StoredSlip[];
  booked: readonly Booked[];
  away: readonly Away[];
};
/** `mostPeople`, `days`: by the time of the month, because each month has its own settings. One that is not in `days` has typed ones. */
export type RunCompany = Omit<MonthCompany, 'mostPeople' | keyof MonthDays> & LookedBackCompany & { mostPeople: ReadonlyMap<number, number>; days: ReadonlyMap<number, MonthDays> };
/** The company as it is for one of the months. */
export const companyIn = (company: RunCompany, month: Date): MonthCompany => ({ ...company, mostPeople: company.mostPeople.get(month.getTime()) ?? 0, ...daysIn(company, month) });
const daysIn = ({ days }: Pick<RunCompany, 'days'>, month: Date): MonthDays => days.get(month.getTime()) ?? TYPED_DAYS;
/** `statutory`: a row for the month itself when it holds that, and for each month that it brings arrears for. `month`: the one it is for. */
export type Slip = { month: Date; holdsMonth: boolean; lines: MonthLine[]; statutory: (Statutory & { month: Date })[]; notes: Note[]; daysWithoutPay: number };

const isSame = (a: Date, b: Date) => a.getTime() === b.getTime();
export const typedFor = (person: RunPerson, month: Date) => person.typed.filter((input) => isSame(input.month, month));
/** Why somebody is left out of the run of a month; null: they are not. */
export const leftOutOf = (typed: readonly RunInput[], month: Date): RunInput | null => typed.find((input) => input.kind === 'LEAVE_OUT' && isSame(input.month, month)) ?? null;

/**
 * Null: not in this run. Without payslips the person is left out of it, and a point says so. A payslip counts for the next one as if it
 * stood in a finished run already, from the oldest month to the newest, so nothing is taken twice. `tellsFacts`: as in whyNotIn.
 */
export function personRun(person: RunPerson, company: RunCompany, run: RunScope, tellsFacts = true): { slips: Slip[]; points: Note[] } | { problem: Problem } | null {
  const { start } = run.month;
  const { old, notPaid, isOwn } = monthsOf(person, company, run);
  if (!isOwn) return onlyArrears(person, company, run, old);

  const pageOf = (month: Date) => pageMonth(company, run, month);
  const personIn = (month: Date): MonthPerson => ({ ...person, inputs: typedFor(person, month) });
  const earn = (month: Date, finished = person.finished) => earnedIn({ ...person, finished }, companyIn(company, month), pageOf(month), tellsFacts);
  const ofRun = earn(start);
  if (!ofRun) return lastWeek(person, company, run, old);
  const leftOut = leftOutOf(person.typed, start);
  if (leftOut) return { slips: [], points: [leftOutPoint(leftOut, person, run.month)] };

  const said = (month: Date, { problem }: { problem: Problem }) => (isSame(month, start) ? { problem } : { problem: { ...problem, text: `${monthInWords(month)}: ${problem.text}` } });
  const months: { month: Date; earned: Earned }[] = [];
  for (const month of [...notPaid, start]) {
    const earned = isSame(month, start) ? ofRun : earn(month)!;
    if ('problem' in earned) return said(month, earned);
    months.push({ month, earned });
  }
  const settled = settleAll(person, company, run, old);
  if ('problem' in settled) return settled;

  let now = { advances: person.advances, overpaid: [...person.overpaid, ...settled.overpaid.map((one) => ({ ...one, id: null }))], owed: person.owed, finishedTax: person.finishedTax, finished: person.finished };
  const slips: Slip[] = [];
  for (const { month, earned: before } of months) {
    const isOfRun = isSame(month, start);
    // PF of an earlier month that the payslip before has taken is not missing any more.
    const earned = now.finished === person.finished ? before : earn(month, now.finished)!;
    if ('problem' in earned) return said(month, earned);
    const slip = slipOf({ ...personIn(month), ...now, isLate: !isOfRun }, companyIn(company, month), pageOf(month), earned, isOfRun ? settled.lines : [], tellsFacts, { before: beforeOf(person.slips, month) });
    if ('problem' in slip) return said(month, slip);
    slips.push({ ...slip, month, holdsMonth: true, statutory: [{ ...slip.statutory, month }, ...(isOfRun ? settled.statutory : [])] });
    now = after(now, month, slip);
  }
  return { slips, points: pointsOf(person, company, run, old, slips, months) };
}

/** The pay of a month and what is typed for it, or what somebody has to say first. Null: the person does not work here then. */
export function earnedIn(person: RunPerson, company: MonthCompany, month: PayMonth, tellsFacts: boolean): Earned | { problem: Problem } | null {
  const inputs = typedFor(person, month.start);
  const earned = monthEarnings({ ...person, inputs, typedBefore: typedFor(person, monthsLater(month.start, -1)) }, company, month, tellsFacts);
  const employed = employedIn(person, month);
  // Hours that are missing are asked for with the reason. Closed days say by themselves whether they were worked.
  const isAsked = !!earned && !company.attendance && (!('problem' in earned) || earned.problem.code === 'HOURS_MISSING');
  return (isAsked && employed && sayDays(person, company, inputs, employed, month, tellsFacts)) || earned;
}

/** What finished runs beside the monthly one have paid and taken for a month that no payslip holds yet. */
export function beforeOf(slips: readonly StoredSlip[], month: Date): Before | undefined {
  const theirs = slips.filter((slip) => !slip.holdsMonth && slip.statutory.some((row) => isSame(row.month, month)));
  if (!theirs.length) return undefined;
  const lines = theirs.filter((slip) => isSame(slip.month, month)).flatMap((slip) => slip.lines.filter(({ type, source }) => type === 'EARNING' && source === 'INPUT'));
  return { lines, taken: takenFor(month, slips) };
}

/** For the page of a month that a run looks at. The run opens by its own month, and an earlier month of the Owner's by the id of that run. */
export const pageMonth = ({ finishedRuns }: Pick<RunCompany, 'finishedRuns'>, { month: ofRun, ownerOnly }: Pick<RunScope, 'month' | 'ownerOnly'>, month: Date): PayMonth =>
  (isSame(month, ofRun.start) ? ofRun : { ...monthOf(month), ...(ownerOnly && { ownRunId: finishedRuns.find((run) => run.ownerOnly && isSame(run.month, month))?.id }) });

export type Standing = Pick<MonthPerson, 'advances' | 'overpaid' | 'owed' | 'finishedTax' | 'finished'>;
/** What is open once a payslip has taken its part, and what that one took of professional tax and of PF that was missed. */
export function after({ advances, overpaid, owed, finishedTax, finished }: Standing, month: Date, { lines, statutory: { taxes } }: PersonMonth): Standing & { overpaid: MonthPerson['overpaid'] } {
  const taken = (of: (line: MonthLine) => boolean) => lines.filter(of).reduce((all, { amount }) => all.plus(amount), new Prisma.Decimal(0));
  const isFound = (day: Date) => ({ detail }: MonthLine) => detail?.of === 'OVERPAID' && detail.found && detail.month === monthText(day);
  const rest = <T extends { id: string | null; open: Prisma.Decimal }>(debts: readonly T[], isOf: (debt: NoInfer<T>) => (line: MonthLine) => boolean): T[] =>
    debts.map((debt) => ({ ...debt, open: debt.open.minus(taken(isOf(debt))) })).filter(({ open }) => open.gt(0));
  const byId = ({ id }: { id: string | null }) => (line: MonthLine) => line.owedId === id;
  const earnings = lines.filter(({ type }) => type === 'EARNING');
  return {
    advances: rest(advances, byId), owed: rest(owed, byId), overpaid: rest(overpaid, (debt) => (debt.id ? byId(debt) : isFound(debt.month))),
    finishedTax: [...finishedTax, { month, ptIncome: ptIncomeOf(earnings), taxablePay: taxableOf(earnings), tax: taxes.professionalTax, taxBefore: taxes.professionalTaxBefore }],
    finished: plusMissed(finished, lines),
  };
}

type AllSettled = { lines: MonthLine[]; statutory: Slip['statutory']; overpaid: { month: Date; parts: MonthPerson['overpaid'][number]['parts']; open: Prisma.Decimal }[] };
/** What the months that are paid still bring, the oldest first. One that cannot be worked out again stops the payslip: it never counts as nothing. */
function settleAll(person: RunPerson, company: RunCompany, run: RunScope, old: readonly HeldMonth[]): AllSettled | { problem: Problem } {
  const all: AllSettled = { lines: [], statutory: [], overpaid: [] };
  for (const { month, ownerOnly, runId } of old) {
    const settled = settle(person, company, oldOf(person, company, month), person.slips, ownerOnly ? runId : undefined);
    if (!settled) continue;
    if ('problem' in settled) return { problem: oldMonthProblem(settled.problem, month) };
    if ('overpaid' in settled) all.overpaid.push(settled.overpaid);
    else {
      all.lines.push(...settled.arrears.lines);
      all.statutory.push(...settled.arrears.statutory);
    }
  }
  return all;
}
export const oldOf = (person: RunPerson, company: Pick<RunCompany, 'days'>, month: Date): OldMonth => oldMonthOf(month, person.slips, person.booked, { inputs: typedFor(person, month), typedBefore: typedFor(person, monthsLater(month, -1)) }, daysIn(company, month));

/**
 * For somebody whose pay is shown again, and whose month belongs to the run of HR: what months of the Owner's own runs still bring comes
 * with the Owner's run, on a payslip that takes nothing but PF and ESI. Whoever is left out of the month waits for the next run, also when
 * an earlier month cannot be worked out again. Once the person is not paid through payroll any more only the last week can bring something.
 */
function onlyArrears(person: RunPerson, company: RunCompany, run: RunScope, old: readonly HeldMonth[]): ReturnType<typeof personRun> {
  if (!run.ownerOnly || person.whose.isHidden || leftOutOf(person.typed, run.month.start)) return null;
  if (!employedIn(person, run.month)) return lastWeek(person, company, run, old);
  const settled = settleAll(person, company, run, old);
  if ('problem' in settled) return settled;
  return arrearsSlip(run, settled);
}

/** A payslip with nothing but what earlier months still bring, and the PF and ESI on it. */
function arrearsSlip(run: RunScope, { lines, statutory }: AllSettled): ReturnType<typeof personRun> {
  return lines.length ? { slips: [{ month: run.month.start, holdsMonth: false, lines: [...lines.filter(({ type }) => type === 'EARNING'), ...lines.filter(({ type }) => type === 'DEDUCTION')], statutory, notes: [], daysWithoutPay: 0 }], points: [] } : null;
}

/**
 * For somebody who is not paid through payroll any more: a day off that waited for the end of its week comes with this run, because no other
 * one has the person. Also in a later month, when the mark was set after the run of its first month: once it is paid, nothing differs any
 * more. Only somebody paid by the hour, by closed days, can have one.
 */
function lastWeek(person: RunPerson, company: RunCompany, run: RunScope, old: readonly HeldMonth[]): ReturnType<typeof personRun> {
  const { notPaidFrom } = person;
  if (!notPaidFrom || notPaidFrom > run.month.start) return null;
  const before = old.filter(({ month }) => isSame(month, monthsLater(notPaidFrom, -1)));
  const isByHour = person.slips.some((slip) => slip.holdsMonth && before.some(({ month }) => isSame(slip.month, month)) && isFromClosed(slip) && slip.lines.some(({ detail }) => (detail as LineDetail | null)?.of === 'HOURS'));
  if (!isByHour) return null;
  const settled = settleAll(person, company, run, before);
  return 'problem' in settled ? settled : arrearsSlip(run, settled);
}

/** "28 to 30 November" */
function daysInWords(first: Date, last: Date): string {
  const month = first.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  return isSame(first, last) ? `${first.getUTCDate()} ${month}` : `${first.getUTCDate()} to ${last.getUTCDate()} ${month}`;
}

/** Somebody who had left, or was not paid through payroll, is never paid by itself for days about which nobody has said whether they were worked. */
function sayDays(person: RunPerson, { parts }: Pick<MonthCompany, 'parts'>, typed: readonly RunInput[], employed: Span, month: PayMonth, tellsFacts: boolean): { problem: Problem } | null {
  const away = awayIn(person.away, employed);
  if (!away) return null;
  const isPerHour = worksOf(person, parts, month, employed)!.perHour;
  if (typed.some(({ kind }) => kind === (isPerHour ? 'HOURS' : 'UNPAID_DAYS'))) return null;
  const { days, about: { left, from, backOn } } = away;
  const inMonth = monthInWords(month.start);
  const link = runPage(person, month, 'Inputs');
  if (!tellsFacts) return { problem: { code: 'SAY_DAYS', text: `Say whether ${inMonth} is paid for ${person.name}: type the ${isPerHour ? 'hours' : 'unpaid days'}.`, link } };
  const lie = `${daysInWords(days[0], days.at(-1)!)} ${month.start.getUTCFullYear()} ${days.length === 1 ? 'lies' : 'lie'}`;
  const why = left
    ? `${person.name} had left on ${inWords(left)}, and that was taken back on ${inWords(backOn)}. ${lie} after it.`
    : `${person.name} was not paid through payroll from ${monthInWords(from)} on, and that was changed on ${inWords(backOn)}. ${lie} before that.`;
  const type = isPerHour ? 'Type the hours: 0 when none of these days was worked.' : `Type the unpaid days: ${days.length} when none of these was worked, 0 when all were.`;
  return { problem: { code: 'SAY_DAYS', text: `${why} ${type}`, link } };
}

const leftOutPoint = ({ reason }: RunInput, person: RunPerson, month: PayMonth): Note => {
  const [comes, link] = [`${monthInWords(month.start)} comes with the next run.`, runPage(person, month, 'Inputs')];
  return { code: 'LEFT_OUT', text: `Left out of this run: ${reason.replace(/[.\s]+$/, '')}. ${comes}`, link, onlyHr: false, others: { text: `Left out of this run. ${comes}`, link } };
};

export function pointsOf(person: RunPerson, company: RunCompany, run: RunScope, old: readonly HeldMonth[], slips: readonly Slip[], months: readonly { month: Date; earned: Earned }[]): Note[] {
  const { start } = run.month;
  const [inputs, payslips] = [runPage(person, run.month, 'Inputs'), runPage(person, run.month, 'Payslips')];
  const point = (code: Note['code'], text: string, link: string): Note => ({ code, text, link, onlyHr: false });
  const points: Note[] = [];
  for (const { month, earned: { employed } } of months) {
    if (isSame(month, start)) continue;
    const { lines } = slips.find((slip) => isSame(slip.month, month))!;
    const net = lines.reduce((all, { type, amount }) => (type === 'EARNING' ? all.plus(amount) : all.minus(amount)), new Prisma.Decimal(0));
    points.push(point('MISSED_MONTH', `${monthInWords(month)} was not paid yet and is in this run: ${rupees(net)} for ${daysInWords(employed.first, employed.last)}.`, payslips));
  }
  const newest = old.at(-1);
  if (newest) points.push(...employedChanged(person, newest, inputs));

  const all = slips.flatMap(({ lines }) => lines);
  const typed = all.filter(({ kind }) => kind === 'ARREARS_BY_HAND');
  const found = all.filter(({ kind }) => kind === 'ARREARS');
  if (typed.length && found.length) {
    const amountOf = (lines: readonly MonthLine[]) => rupees(lines.reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0)));
    points.push(point('ARREARS_TWICE', `Arrears of ${amountOf(typed)} are typed, and ${amountOf(found)} were found for ${listed(found.map(({ month }) => monthInWords(month!)))}. Is it the same money?`, inputs));
  }
  const back = later(company.firstMonth, monthsLater(start, -MONTHS_BACK));
  const reviewedAt = person.slips.filter(({ holdsMonth }) => holdsMonth).sort((a, b) => b.month.getTime() - a.month.getTime())[0]?.run.reviewedAt;
  const tooEarly = person.entries.filter(({ createdAt, voidedAt, effectiveFrom, endedOn }) => reviewedAt && createdAt > reviewedAt && !voidedAt && effectiveFrom < back && !(endedOn && endedOn < company.firstMonth));
  if (back > company.firstMonth && tooEarly.length) {
    const from = tooEarly.map(({ effectiveFrom }) => later(effectiveFrom, company.firstMonth)).sort((a, b) => a.getTime() - b.getTime())[0];
    points.push(point('TOO_FAR_BACK', `The pay changed from ${inWords(from)} on. Only the months from ${monthInWords(back)} on are worked out again: type the rest as arrears.`, inputs));
  }
  return points;
}

const listed = (words: readonly string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]);

/** Pay does not follow a joining day or a last day that changed after the payment, so somebody has to. Only the newest month that is paid is compared. */
function employedChanged(person: RunPerson, { month, ownerOnly, runId }: HeldMonth, inputsOfRun: string): Note[] {
  const slip = person.slips.find((one) => one.holdsMonth && isSame(one.month, month))!;
  const [then, now] = [employedThen(slip), employedIn(person, monthOf(month))];
  if (!now || !isOwedIn(person, month) || (isSame(then.first, now.first) && isSame(then.last, now.last))) return [];
  const span = ({ first, last }: Span) => daysInWords(first, last);
  const was = `${monthInWords(month)} was paid for ${span(then)}. By the record it is ${span(now)} now`;
  const isPaidOn = (day: Date) => day >= then.first && day <= then.last;
  let gone = 0;
  for (let day = then.first; day <= then.last; day = dayAfter(day)) if (day < now.first || day > now.last) gone += 1;
  const isLonger = !isPaidOn(now.first) || !isPaidOn(now.last);
  const point = (text: string, link: string): Note => ({ code: 'EMPLOYED_CHANGED', text, link, onlyHr: false });
  if (isFromClosed(slip)) {
    // Nothing is typed for such a month: what is changed under Month close comes with the next run.
    const isPaid = (date: string) => date >= formatDay(then.first) && date <= formatDay(then.last);
    const isGone = (date: string) => date < formatDay(now.first) || date > formatDay(now.last);
    const toChange = (person.closedDays ?? []).filter(({ date, kind, unpaidHalves }) => isPaid(date) && isGone(date) && kind === 'SHIFT' && unpaidHalves < 2).length;
    if (!isLonger && !toChange) return [];
    const [change, type] = [`Change the paid days of ${monthInWords(month)} under Month close${toChange ? `: ${counted(toChange, 'day', 'days')} to absent` : ''}`, 'type what was paid too little as an earning'];
    if (isLonger) return [point(`${was}, and pay does not follow by itself. ${toChange ? `${change}, and ${type}` : `T${type.slice(1)}`}.`, inputsOfRun)];
    return [point(`${was}, and pay does not follow by itself. ${change}.`, `/hr/month-close?month=${monthText(month)}`)];
  }
  if (isLonger && gone) return [point(`${was}, and pay does not follow by itself. Put the unpaid days of ${monthInWords(month)} right, and type what was paid too little as an earning.`, inputsOfRun)];
  if (isLonger) return [point(`${was}, and pay does not follow by itself. Type the difference as an earning.`, inputsOfRun)];
  const ofMonth = slip.lines.map(({ detail }) => detail as LineDetail | null).find((detail) => detail?.of === 'MONTH');
  const paidUnpaid = ofMonth?.of === 'MONTH' ? new Prisma.Decimal(ofMonth.unpaidDays) : null;
  const typedNow = typedFor(person, month).find(({ kind }) => kind === 'UNPAID_DAYS')?.number ?? new Prisma.Decimal(0);
  // Somebody has done it already.
  if (paidUnpaid && typedNow.minus(paidUnpaid).gte(gone)) return [];
  const link = runPage(person, { ...monthOf(month), ...(ownerOnly && { ownRunId: runId }) }, 'Inputs');
  return [point(`${was}, and pay does not follow by itself. Put the ${paidUnpaid ? 'unpaid days' : 'hours'} of ${monthInWords(month)} right${paidUnpaid ? `: ${gone} more` : ''}.`, link)];
}
