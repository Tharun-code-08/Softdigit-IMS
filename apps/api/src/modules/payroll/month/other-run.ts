import { Prisma } from '@prisma/client';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { monthOf, type PayMonth } from '../month-pay';
import { monthInWords, monthsLater, monthText } from '../pay-months';
import { leaveLine, type LeaveMonth, leaveMonths, leavePay, leaveQuestion, type LeaveTyped, leaveWages, type LeaveWorth, runEndOf } from '../run/leaver';
import { lastDayChanged, leavePaidBefore, leftForLeaver, leftOwed, type MonthFacts, monthsOfOther, type OtherPoint, type OtherType, paidElsewhere, planForLastPay } from '../run/other-runs';
import { later } from '../statutory/covers';
import { wholeMonth } from '../statutory/wages';
import { payOf } from './deductions';
import { MONTHS_BACK } from './finished';
import { type MonthLine, type Span, typedLines } from './month-lines';
import type { Note } from './month-notes';
import { employedThen, oldMonthProblem, partsThen, type Settled, settleWith, shouldBe } from './old-month';
import { coversIn, type Earned, employedIn, type MonthCompany, type MonthPerson, problem, type Problem, runPage, type SlipKind, slipOf, undecided, whyNotIn, worksOf } from './person-month';
import { after, beforeOf, earnedIn, oldOf, personRun, pointsOf, type RunCompany, type RunInput, type RunPerson, type Slip, type Standing, typedFor } from './person-run';
import { NO_TAXES, type Statutory } from './statutory';
import { goesWith, type HeldMonth, isOwedIn, openMonth, type RunScope } from './whose-months';

/** What a leaver or an extra run brings one person. No database here. */

/** `lastDay`: exactly with a leaver run, the last working day that it was made for. */
export type OtherScope = RunScope & { type: OtherType; lastDay: Date | null };
/** Another finished run beside the monthly ones that has the person. */
export type OtherOne = Parameters<typeof paidElsewhere>[0];
export type OtherFacts = {
  /** What is typed for this run alone and was not taken out. */
  typed: readonly RunInput[];
  /** A finished leaver run for the same last day has asked about the leave already. Then this one does not ask, and still pays what is typed. */
  isLeavePaid: boolean;
  /** The newest finished leaver run that has paid some leave. One for the same last day only when some is typed here too. */
  leaveBefore: (Parameters<typeof leavePaidBefore>[0] & { ownerOnly: boolean }) | null;
  /** Those of the same month. */
  elsewhere: readonly OtherOne[];
};
type Result = ReturnType<typeof personRun>;

const ZERO = new Prisma.Decimal(0);
const isSame = (a: Date, b: Date) => a.getTime() === b.getTime();
const NOTHING: Statutory = { wages: ZERO, pf: null, esi: null, taxes: NO_TAXES, law: {} };

/** Which months the run looks at again, and which it pays. */
export function monthsIn(person: RunPerson, company: RunCompany, run: OtherScope): { old: HeldMonth[]; notPaid: Date[] } {
  const { start } = run.month;
  const facts: MonthFacts[] = [];
  const held = new Map(person.held.map((one) => [one.month.getTime(), one]));
  // What comes of any month is the business of the Owner's last run for somebody, because no other run comes after it.
  const isMine = (one: HeldMonth) => !one.isLater && (goesWith(one, person.whose.isHidden, run) || (run.type === 'LEAVER' && run.ownerOnly));
  for (let month = later(company.firstMonth, monthsLater(start, -MONTHS_BACK)); month <= start; month = monthsLater(month, 1)) {
    const one = held.get(month.getTime());
    const open = openMonth(person, company, month);
    facts.push({ month, works: isOwedIn(person, month), isHeld: !!one, goesWith: !!one && isMine(one), isMonthlyFinished: open.isMissed && open.isOwners === run.ownerOnly });
  }
  const { old, notPaid } = monthsOfOther(run.type, facts);
  return { old: old.map((month) => held.get(month.getTime())!), notPaid };
}

/** Whether a month that no run has paid is for a run of the Owner's. */
export const isOwnersMonth = (person: RunPerson, company: RunCompany, month: Date): boolean => openMonth(person, company, month).isOwners;

/** The numbers for the unused leave. */
export function leaveTyped(typed: readonly RunInput[]): LeaveTyped {
  const [number, amount] = [(kind: RunInput['kind']) => typed.find((one) => one.kind === kind)?.number ?? null, (kind: RunInput['kind']) => typed.find((one) => one.kind === kind)?.amount ?? null];
  return { leaveDays: number('LEAVE_DAYS'), daysWorked: number('DAYS_WORKED'), payBefore: amount('PAY_BEFORE'), earlierDays: number('EARLIER_DAYS'), earlierPay: amount('EARLIER_PAY') };
}

/** The months whose pay a day of leave goes by, for the last working day of the run. */
export const monthsOfLeave = (person: RunPerson, { law }: Pick<RunCompany, 'law'>, lastDay: Date): Date[] => leaveMonths(lastDay, person, lawOn(law, 'LEAVE_DAY_PAY', TAMIL_NADU, lastDay)!.months);

/** Null: the run has nothing to do with the person. Otherwise as personRun. `isOwner`: the Owner reads it, who may know of the own runs. */
export function otherRun(person: RunPerson, company: RunCompany, run: OtherScope, facts: OtherFacts, tellsFacts = true, isOwner = false): Result {
  const { start } = run.month;
  const isLeaver = run.type === 'LEAVER';
  if (person.whose.isHidden && !run.ownerOnly) return null;
  const pageOf = (month: Date): PayMonth => ({ ...monthOf(month), ...(run.id && { ownRunId: run.id, ...(!isSame(month, start) && { isEarlier: true }) }) });
  const ofRun = pageOf(start);
  const [typedPage, companyIn] = [runPage(person, ofRun, 'Inputs'), (month: Date): MonthCompany => ({ ...company, mostPeople: company.mostPeople.get(month.getTime()) ?? 0 })];

  const otherDay = isLeaver && lastDayChanged(person, run.lastDay!);
  if (otherDay) return problem('LAST_DAY_CHANGED', otherDay, `/hr/employees/${person.id}?tab=job`);
  const forLeave = isLeaver ? monthsOfLeave(person, company, run.lastDay!) : [];
  const isWithOwner = (month: Date) => person.held.some((one) => one.ownerOnly && isSame(one.month, month));
  const { old, notPaid } = monthsIn(person, company, run);
  const kept = notPaid.find((month) => isOwnersMonth(person, company, month));
  const taken = [start, ...forLeave].find(isWithOwner);
  if (!run.ownerOnly && (taken || kept)) {
    if (isOwner) {
      const again = isLeaver ? 'Delete this run and start it again: then it is one of your own.'
        : `${person.name} needs an extra run apart, made for people whose pay is hidden. Start this one again for the others.`;
      const text = taken ? `Your own run has ${monthInWords(taken)} of ${person.name}. ${again}`
        : `Your own run for ${monthInWords(kept!)} still has to pay ${person.name}. Finish that one first, and calculate this one again.`;
      return problem('NOT_IN_RUN', text, typedPage);
    }
    const text = isLeaver ? 'The Owner has a month that this last pay needs. Ask the Owner.' : `The Owner has ${monthInWords(start)} of ${person.name}.`;
    return problem('NOT_IN_RUN', text, typedPage);
  }
  const wrongPart = wrongPartIn(facts.typed, company, typedPage);
  if (wrongPart) return wrongPart;

  const months: { month: Date; earned: Earned }[] = [];
  const inMonth = (month: Date, { code, text, link }: Problem): { problem: Problem } => ({ problem: { code, text: isSame(month, start) ? text : `${monthInWords(month)}: ${text}`, link } });
  for (const month of notPaid) {
    const earned = earnedIn(person, companyIn(month), pageOf(month), tellsFacts);
    // Whoever is owed a month works here in it.
    if (!earned) continue;
    if ('problem' in earned) return inMonth(month, earned.problem);
    months.push({ month, earned });
  }

  const typed = typedLines(facts.typed, company.parts);
  const settled = settleOld(person, company, run, old, typed);
  if ('problem' in settled) return settled;
  const leave = isLeaver && (!facts.isLeavePaid || facts.typed.some(({ kind }) => kind === 'LEAVE_DAYS')) ? leaveOf(person, company, facts.typed, forLeave, months, typedPage) : null;
  if (leave && 'problem' in leave) return leave;
  const forRun = [...typed, ...(leave ? [leave] : [])];

  const own = months.find(({ month }) => isSame(month, start));
  const last = own ? null : withoutPay(person, companyIn(start), ofRun, old.find(({ month }) => isSame(month, start)), forRun, isLeaver ? settled : { ...settled, overpaid: [] }, tellsFacts);
  if (last && 'problem' in last) return last;
  type Part = { month: Date; earned: Earned; kind: SlipKind; ownRow: boolean };
  const parts: Part[] = [
    ...months.map(({ month, earned }): Part => ({ month, earned: isSame(month, start) ? { ...earned, lines: [...earned.lines, ...forRun] } : earned, kind: { before: beforeOf(person.slips, month) }, ownRow: true })),
    ...(last ? [{ month: start, earned: last.earned, kind: last.kind, ownRow: last.hasRow }] : []),
  ];
  const isLast = ({ month }: Part) => isSame(month, start);
  const linesOf = (part: Part) => [...part.earned.lines, ...(isLast(part) ? settled.lines : [])];
  const runEnd = isLeaver ? runEndOf(parts.map((part) => ({ month: part.month, pay: payOf(linesOf(part).filter(({ type }) => type === 'EARNING')) }))) : undefined;

  let now: Standing = isLeaver
    ? { advances: person.advances, overpaid: [...person.overpaid, ...settled.overpaid.map((one) => ({ ...one, id: null }))], owed: person.owed, finishedTax: person.finishedTax, finished: person.finished }
    : { advances: [], overpaid: [], owed: [], finishedTax: person.finishedTax, finished: person.finished };
  const slips: Slip[] = [];
  for (const part of parts) {
    const { month, kind, ownRow } = part;
    // PF of an earlier month that the payslip before has taken is not missing any more.
    const again = kind.withoutPay || now.finished === person.finished ? null : earnedIn({ ...person, finished: now.finished }, companyIn(month), pageOf(month), tellsFacts);
    if (again && 'problem' in again) return inMonth(month, again.problem);
    const earned = again ? { ...again, lines: [...again.lines, ...(isLast(part) ? forRun : [])] } : part.earned;
    const inputs = [...typedFor(person, month), ...(isLast(part) ? facts.typed : [])];
    const standing: MonthPerson = { ...person, ...now, isLate: !isLast(part), advances: now.advances.map((advance) => planForLastPay(advance, month)), inputs };
    const slip = slipOf(standing, companyIn(month), pageOf(month), earned, isLast(part) ? settled.lines : [], tellsFacts, { ...kind, isExtra: !isLeaver, runEnd });
    if ('problem' in slip) return inMonth(month, slip.problem);
    const holdsMonth = !kind.withoutPay;
    // Of a month that is held its row has the PF and ESI that these earnings add.
    const others = isLast(part) ? settled.statutory.filter((row) => !ownRow || !isSame(row.month, start)) : [];
    slips.push({ ...slip, month, holdsMonth, statutory: [...(ownRow ? [{ ...slip.statutory, month }] : []), ...others] });
    now = after(now, month, slip);
  }

  // Whoever leaves has no later monthly run that takes the rest.
  const isLeaving = !!person.exitDate && person.exitDate <= ofRun.end;
  const open = isLeaver ? leftOver(now, slips, company, leftOwed) : isLeaving ? leftOver(person, slips, company, leftForLeaver) : [];
  if (!slips.length) return { slips, points: [{ code: 'LEFT_OUT', text: 'Has nothing in this run: nothing is typed for it, and no earlier month brings anything.', link: typedPage, onlyHr: false }, ...open] };
  const points = pointsOf(person, company, { ...run, month: ofRun }, old, slips, isLeaver ? [] : months);
  return { slips, points: [...points, ...open, ...elsewhereOf(facts, isLeaver)] };
}

const asNote = ({ code, text, link }: OtherPoint, isOwners = false): Note => ({ code, text, link, onlyHr: false, ...(isOwners && { onlyOwner: true as const }) });
/** Of a run of the Owner's nobody else is told. */
const elsewhereOf = ({ elsewhere, leaveBefore }: OtherFacts, isLeaver: boolean): Note[] => [
  ...elsewhere.map((one) => asNote(paidElsewhere(one), one.ownerOnly)), ...(isLeaver && leaveBefore ? [asNote(leavePaidBefore(leaveBefore), leaveBefore.ownerOnly)] : []),
];

/** What the run leaves open of what somebody owes. */
function leftOver({ advances, overpaid, owed }: Pick<Standing, 'advances' | 'overpaid' | 'owed'>, slips: readonly Slip[], { parts }: RunCompany, say: typeof leftOwed): Note[] {
  const cut = slips.flatMap(({ lines }) => lines.flatMap(({ name, detail }) => (detail?.of === 'CUT' ? [{ what: name, open: new Prisma.Decimal(detail.left) }] : [])));
  const all = [
    ...advances.map(({ open }) => ({ what: 'the advance', open })), ...overpaid.map(({ month, open }) => ({ what: `what was overpaid in ${monthInWords(month)}`, open })),
    ...owed.map(({ componentId, month, open }) => ({ what: `${parts.get(componentId)!.name} of ${monthInWords(month)}`, open })), ...cut,
  ];
  return all.map(({ what, open }) => asNote(say(what, open)));
}

/** As payIn says it of what is typed for a month. */
function wrongPartIn(typed: readonly RunInput[], { parts }: RunCompany, link: string): { problem: Problem } | null {
  for (const { componentId } of typed) {
    const part = componentId && parts.get(componentId);
    if (part && part.kind === 'OLD_STATUTORY') return problem('OLD_PART', `"${part.name}" is a deduction of the payroll of before. Take it out.`, link);
    if (part && !part.kind) return problem('PART_NOT_SET', `"${part.name}" has no kind yet.`, '/hr/payroll/components');
  }
  return null;
}

type AllOld = Settled & { overpaid: { month: Date; parts: MonthPerson['overpaid'][number]['parts']; open: Prisma.Decimal }[] };
/** What the months that are paid still bring, the oldest first. PF and ESI of the month of the run itself are worked out with what is typed for the run. */
function settleOld(person: RunPerson, company: RunCompany, run: OtherScope, old: readonly HeldMonth[], typed: readonly MonthLine[]): AllOld | { problem: Problem } {
  const all: AllOld = { lines: [], statutory: [], overpaid: [] };
  const counting = typed.filter(({ type, wageGroup }) => type === 'EARNING' && wageGroup !== 'NEVER');
  for (const { month, ownerOnly, runId } of old) {
    const { settled, added } = settleWith(person, company, oldOf(person, month), person.slips, isSame(month, run.month.start) ? counting : [], ownerOnly ? runId : undefined);
    if (settled && 'problem' in settled) return { problem: oldMonthProblem(settled.problem, month) };
    if (settled && 'overpaid' in settled) all.overpaid.push(settled.overpaid);
    for (const one of [settled && 'arrears' in settled ? settled.arrears : null, added]) {
      if (!one) continue;
      all.lines.push(...one.lines);
      all.statutory.push(...one.statutory);
    }
  }
  return all;
}

/** The line for the unused leave, or what has to be typed for it. Null: no day is left. */
function leaveOf(person: RunPerson, company: RunCompany, typed: readonly RunInput[], months: readonly Date[], paidHere: readonly { month: Date; earned: Earned }[], link: string): MonthLine | { problem: Problem } | null {
  const known: LeaveMonth[] = [];
  for (const month of months) {
    const here = paidHere.find((one) => isSame(one.month, month));
    if (here) {
      // With what an extra run has paid for the month already.
      known.push({ month, pay: leaveWages([...here.earned.lines, ...(beforeOf(person.slips, month)?.lines ?? []).map((line) => ({ ...line, type: 'EARNING' as const, kind: null }))]) });
      continue;
    }
    if (!person.slips.some((slip) => slip.holdsMonth && isSame(slip.month, month))) {
      known.push({ month, pay: null });
      continue;
    }
    // As it should be by what is known now, and not only what was paid.
    const old = oldOf(person, month);
    const should = shouldBe(person, partsThen(company.parts, old.slip.lines), old);
    if ('problem' in should) return { problem: oldMonthProblem(should.problem, month) };
    known.push({ month, pay: leaveWages([...should.lines, ...old.typed]) });
  }
  const pay = leavePay(leaveTyped(typed), known);
  if (!pay) return null;
  if ('missing' in pay) return problem('LEAVE_DAY_UNKNOWN', leaveQuestion(person, pay, known), link);
  return leaveLine(typed.find(({ kind }) => kind === 'LEAVE_DAYS')!.id, pay satisfies LeaveWorth, known);
}

type WithoutPay = { earned: Earned; kind: SlipKind; /** Whether the payslip has a row for the month itself. */ hasRow: boolean };
/**
 * For a month of the run that this run does not pay: a payslip with nothing but what is typed for the run and what earlier months bring, also when that is
 * only pay that was too much. Null: there is nothing of either. `held`: the month is paid by another run already.
 */
function withoutPay(person: RunPerson, company: MonthCompany, month: PayMonth, held: HeldMonth | undefined, lines: MonthLine[], settled: Settled & Pick<AllOld, 'overpaid'>, tellsFacts: boolean): WithoutPay | { problem: Problem } | null {
  if (!lines.length && !settled.lines.length && !settled.overpaid.length) return null;
  const none = (span: Span): Earned => ({ employed: span, works: worksOf(person, company.parts, month, span)!, lines, covers: { pf: { cover: 'OUT', employeeOn: 'CEILING', employerOn: 'CEILING' }, esi: 'OUT' }, lastPaid: span.last, daysWithoutPay: 0 });
  if (held) {
    const row = settled.statutory.find((one) => isSame(one.month, month.start));
    return { earned: none(employedThen(person.slips.find((slip) => slip.holdsMonth && isSame(slip.month, month.start))!)), kind: { withoutPay: true, settled: row ?? NOTHING }, hasRow: true };
  }
  const employed = employedIn(person, month);
  if (!lines.length) return { earned: none(employed ?? { first: month.start, last: month.end }), kind: { withoutPay: true, settled: NOTHING }, hasRow: false };
  if (!employed) return problem('INPUT_DOES_NOT_FIT', `Something is typed for this run, but ${person.name} ${whyNotIn(person, month, tellsFacts)} in ${monthInWords(month.start)}. Take it out.`, runPage(person, month, 'Inputs'));
  const { pf, esi } = coversIn(person, company, month, employed.last);
  if (!pf || !esi) return tellsFacts ? problem('NOT_DECIDED', `Nobody has decided yet whether ${person.name} is in ${pf ? 'ESI' : 'PF'}.`, `/hr/employees/${person.id}?tab=salary`) : undecided(person);
  // Whether the employee pays ESI goes by the pay of a full month.
  if (typeof wholeMonth(person.lines, company.parts, company.law, employed.last) === 'string') return problem('NO_PAY_LINES', `No pay is set for ${monthInWords(month.start)}.`, `/hr/employees/${person.id}?tab=salary`);
  return { earned: { ...none(employed), covers: { pf, esi } }, kind: { withoutPay: true, before: beforeOf(person.slips, month.start) }, hasRow: true };
}

/** For the page: the months from the first to the last, as 2026-09. */
export const spanOfMonths = (months: readonly Date[]): { from: string; to: string } | null => (months.length ? { from: monthText(months[0]), to: monthText(months.at(-1)!) } : null);
