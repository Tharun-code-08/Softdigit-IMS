import { type HrPfBase, type PayslipLine, type PayslipLineKind, Prisma, type SalaryPartKind } from '@prisma/client';
import type { LawRow } from '../../hr-settings/law-values';
import { monthOf } from '../month-pay';
import { knownAt, type PricedEntry } from '../pay-amounts';
import { dayAfter, formatDay, parseDay } from '../pay-lines';
import { monthInWords } from '../pay-months';
import { taxMarks } from '../setup/pay-parts';
import type { PfCover } from '../statutory/contributions';
import { money } from '../statutory/pay-view';
import { wholeMonth } from '../statutory/wages';
import { addUp, takenFor, type TakenRow } from './finished';
import type { AttendanceRules } from './closed-month';
import { type LineDetail, type LinePart, type MonthLine, type MonthPart, RULE_GROUPS, type Span } from './month-lines';
import { type MonthDays, type Pay, payIn, payLines, type PayPerson, type Problem } from './person-month';
import { addedFor, addedLines, type Statutory, statutoryOf } from './statutory';
import { isNumberKind, type MonthInput } from './typed-inputs';

/**
 * A month that is paid is worked out again with what is known now, and what differs is paid or taken with a later run. No database here.
 * How long somebody worked in it, which parts unpaid days made less, how each part counted, and whether its days were typed or came from
 * attendance stay as they were: from the payslip. Closed days count with what HR changed after the payment, so a change is paid or taken
 * once, as the difference to everything that was paid for the month.
 */

type Decimal = Prisma.Decimal;
type Parts = ReadonlyMap<string, MonthPart>;

export type SlipLine = Pick<PayslipLine, 'kind' | 'source' | 'componentId' | 'owedId' | 'name' | 'type' | 'amount' | 'detail' | 'wageGroup' | 'countsForPt' | 'taxable' | 'month'>;
/** A payslip of a finished run. `month`: the one it is for. `holdsMonth`: whether it has the pay of that month. */
export type StoredSlip = {
  month: Date; holdsMonth: boolean; run: { id: string; ownerOnly: boolean; reviewedAt: Date | null; approvedAt: Date | null };
  lines: SlipLine[]; statutory: TakenRow[];
};
/** Pay that a finished run has said was too much. `givenUp`: what the company does not ask for any more. */
export type Booked = { month: Date; ownerOnly: boolean; parts: LinePart[]; givenUp: Decimal };

export type PartAmount = { componentId: string | null; kind: PayslipLineKind; name: string; amount: Decimal };
/** `paid`: on the payslip that holds it, and as arrears since. `typed`: earnings that were typed for it, which nobody can change any more. */
export type OldMonth = MonthDays & {
  /** Whether ESI paid the maternity leave in it. */
  esiPays: boolean;
  /** For the month before it, of which the last week can end in this one. */
  typedBefore: MonthInput[];
  month: Date; slip: StoredSlip; employed: Span; numbers: MonthInput[]; paid: PartAmount[]; booked: PartAmount[]; givenUp: Decimal; typed: SlipLine[];
  /** Whether a run of the Owner's had a part in it. */
  withOwners: boolean;
};

const keyOf = ({ componentId, kind }: Pick<PartAmount, 'componentId' | 'kind'>): string => componentId ?? kind;
const isSame = (a: Date | null, b: Date) => a?.getTime() === b.getTime();
const isEarning = ({ type }: Pick<SlipLine, 'type'>) => type === 'EARNING';
const detailOf = ({ detail }: Pick<SlipLine, 'detail'>) => detail as LineDetail | null;
/** What a payslip pays by the pay itself and by the rules, without typed amounts and arrears. */
const isOfMonth = (line: SlipLine) => isEarning(line) && (line.source === 'PAY' || line.source === 'RULE');
const amountsOf = (parts: readonly LinePart[]): PartAmount[] => parts.map((part) => ({ ...part, amount: new Prisma.Decimal(part.amount) }));

/** The days on which somebody worked here in the month, as the payslip that holds it says. */
export function employedThen({ lines }: Pick<StoredSlip, 'lines'>): Span {
  const { employed } = lines.map(detailOf).find((detail): detail is Extract<LineDetail, { employed: object }> => !!detail && 'employed' in detail)!;
  return { first: parseDay(employed.from), last: parseDay(employed.to) };
}

/** Whether the days of a payslip were closed ones. */
export const isFromClosed = ({ lines }: Pick<StoredSlip, 'lines'>): boolean => lines.map(detailOf).some((detail) => !!detail && 'closed' in detail && !!detail.closed);
/** How the closed days of a month were paid, as the payslip that holds it says. Null: its days were typed. `now`: by the settings, for one without pay per month, which needs none of them. */
export function attendanceThen(slip: Pick<StoredSlip, 'lines'>, now: AttendanceRules | null): AttendanceRules | null {
  if (!isFromClosed(slip)) return null;
  const then = slip.lines.map(detailOf).flatMap((detail) => (detail?.of === 'MONTH' && detail.closed ? [detail.closed] : []))[0];
  return then ? { oneDayPay: then.oneDayPay, cutsLate: then.cutsLate } : (now ?? { oneDayPay: 'MONTH_DAYS', cutsLate: false });
}

/** A month that one of these payslips holds, with everything that was paid for it. `inputs`: what counts for it now. `days`: by the settings. */
export function oldMonthOf(month: Date, slips: readonly StoredSlip[], booked: readonly Booked[], { inputs, typedBefore }: { inputs: readonly MonthInput[]; typedBefore: readonly MonthInput[] }, days: MonthDays): OldMonth {
  const slip = slips.find((one) => one.holdsMonth && isSame(one.month, month))!;
  const since = slips.flatMap(({ lines, run }) => lines.filter((line) => line.kind === 'ARREARS' && isSame(line.month, month)).map((line) => ({ run, parts: (detailOf(line) as Extract<LineDetail, { of: 'ARREARS' }>).parts })));
  const tooMuch = booked.filter((one) => isSame(one.month, month));
  const details = slip.lines.map(detailOf);
  return {
    attendance: attendanceThen(slip, days.attendance), daysBefore: days.daysBefore, typedBefore: [...typedBefore], esiPays: details.some((detail) => (detail?.of === 'MONTH' && !!detail.closed?.esiPays) || (detail?.of === 'HOURS' && !!detail.esiPays)),
    month, slip, employed: employedThen(slip), numbers: inputs.filter(({ kind }) => isNumberKind(kind)),
    paid: [...slip.lines.filter(isOfMonth).map(({ componentId, kind, name, amount }) => ({ componentId, kind: kind!, name, amount })), ...since.flatMap(({ parts }) => amountsOf(parts))],
    booked: tooMuch.flatMap(({ parts }) => amountsOf(parts)), givenUp: addUp(tooMuch.map(({ givenUp }) => givenUp)),
    typed: slips.filter((one) => isSame(one.month, month)).flatMap(({ lines }) => lines.filter((line) => isEarning(line) && line.source === 'INPUT')),
    withOwners: [slip.run, ...since.map(({ run }) => run), ...tooMuch].some(({ ownerOnly }) => ownerOnly),
  };
}

/** The parts of the pay as the payslip counted them. One that it does not have is as it is today. */
export function partsThen(parts: Parts, lines: readonly SlipLine[]): Parts {
  const then = new Map(parts);
  for (const line of lines) {
    const part = line.componentId && line.source === 'PAY' && isEarning(line) ? parts.get(line.componentId) : undefined;
    if (!part) continue;
    const detail = detailOf(line);
    then.set(part.id, {
      ...part, kind: line.kind as SalaryPartKind, wageGroup: line.wageGroup, countsForPt: line.countsForPt, taxable: line.taxable,
      // A part can have a line per hour beside the one per month.
      reducedForUnpaid: detail?.of === 'MONTH' ? detail.reduced : then.get(part.id)!.reducedForUnpaid,
    });
  }
  return then;
}

type OldPay = { pay: Pay; lines: MonthLine[] };
/**
 * Somebody as the payslip of a month knew them. A last day that is still the one it knew ends the last week of the month, also when it was
 * entered since, because no later payslip pays a day off in it; and so does the end of the pay with the month. An earlier last day takes
 * the days off and holidays behind it. What was worked behind it stays until HR changes it under Month close. A last day that was taken
 * back changes nothing: what the month has paid ahead is not paid by the next one.
 */
function asThen<P extends PayPerson>(person: P, { month, employed: { first, last }, esiPays }: OldMonth): P {
  const { start, end } = monthOf(month);
  const { joiningDate, exitDate, notPaidFrom, paidAhead = [] } = person;
  const hadLeft = last < end || exitDate?.getTime() === last.getTime() || paidAhead.some((date) => date >= formatDay(start) && date <= formatDay(end));
  const isPaidUntilEnd = notPaidFrom?.getTime() === dayAfter(end).getTime();
  return {
    ...person, status: 'ACTIVE', isActive: true, notPaidFrom: isPaidUntilEnd ? notPaidFrom : null, joiningDate: joiningDate && joiningDate > first ? first : joiningDate,
    exitDate: hadLeft ? last : null, goneAfter: exitDate && exitDate < last ? exitDate : null, maternity: esiPays ? { paidBy: 'ESI', saidOn: start } : null,
  };
}

/** What the month pays by the pay of `lines` and the numbers and closed days of now, or what has to be put right before anybody can say it. */
export function shouldBe(person: PayPerson, parts: Parts, old: OldMonth, ownRunId?: string): OldPay | { problem: Problem } {
  const { month, employed, numbers, typedBefore, attendance, daysBefore } = old;
  const thatMonth = { ...monthOf(month), ...(ownRunId && { ownRunId }) };
  const lines = person.lines.filter(({ componentId }) => parts.get(componentId)?.type === 'EARNING');
  const pay = payIn({ ...(attendance ? asThen(person, old) : person), lines, inputs: numbers, typedBefore }, { parts, attendance, daysBefore }, thatMonth, employed);
  return 'problem' in pay ? pay : { pay, lines: payLines(pay, employed, thatMonth) };
}

/**
 * What was paid too little, or too much, by part. One of the two is above 0 at most, and `parts` add up to it. What was given up is
 * never paid again.
 */
export function difference(should: readonly PartAmount[], { paid, booked, givenUp }: Pick<OldMonth, 'paid' | 'booked' | 'givenUp'>): { arrears: Decimal; overpaid: Decimal; parts: PartAmount[] } {
  const all = new Map<string, PartAmount>();
  const add = (amounts: readonly PartAmount[], sign: 1 | -1) => {
    for (const { componentId, kind, name, amount } of amounts) {
      const key = keyOf({ componentId, kind });
      const before = all.get(key) ?? { componentId, kind, name, amount: new Prisma.Decimal(0) };
      all.set(key, { ...before, amount: before.amount.plus(amount.times(sign)) });
    }
  };
  add(should, 1);
  add(paid, -1);
  add(booked, 1);
  const parts = [...all.values()];
  const open = addUp(parts.map(({ amount }) => amount));
  const arrears = Prisma.Decimal.max(0, open.minus(givenUp));
  const overpaid = Prisma.Decimal.max(0, open.negated());
  const without = (some: PartAmount[]) => some.filter(({ amount }) => !amount.isZero());
  if (overpaid.gt(0)) return { arrears, overpaid, parts: without(parts.map((part) => ({ ...part, amount: part.amount.negated() }))) };
  if (arrears.isZero()) return { arrears, overpaid, parts: [] };
  const largest = parts.reduce((most, part) => (part.amount.gt(most.amount) ? part : most));
  return { arrears, overpaid, parts: without(parts.map((part) => (part === largest ? { ...part, amount: part.amount.minus(givenUp) } : part))) };
}

export const lineParts = (parts: readonly PartAmount[]): LinePart[] => parts.map(({ componentId, kind, name, amount }) => ({ componentId, kind, name, amount: money(amount) }));

/** How a part of a difference counts. Extra time and work on a holiday are no part of the pay, and count as their rule says. */
function marksOf({ componentId, kind }: PartAmount, parts: Parts) {
  const part = componentId ? parts.get(componentId) : undefined;
  return part ? { wageGroup: part.wageGroup, ...taxMarks(part) } : { wageGroup: RULE_GROUPS[kind as keyof typeof RULE_GROUPS], countsForPt: true, taxable: true };
}

/** The law as it was used for a stored payslip: a value that was entered since for an earlier day changes nothing for it. */
const lawThen = (law: readonly LawRow[], used: Statutory['law']): LawRow[] =>
  law.filter(({ key, validFrom }) => !(key in used) || used[key as keyof typeof used] === formatDay(validFrom));

export type Settled = { lines: MonthLine[]; statutory: (Statutory & { month: Date })[] };
/** The arrears of a month with the PF and ESI on them. `all`: everything that was paid for the month, by any run. */
function arrearsOf(person: PayPerson & { entries: readonly PricedEntry[] }, old: OldMonth, parts: Parts, lines: MonthLine[], { arrears, parts: ofParts }: ReturnType<typeof difference>, slips: readonly StoredSlip[], law: readonly LawRow[]): Settled {
  const { month, slip, typed, paid, booked, givenUp, withOwners } = old;
  const { end } = monthOf(month);
  const row = slip.statutory.find((one) => isSame(one.month, month))!;
  const used = lawThen(law, row.law as Statutory['law']);
  const none = new Prisma.Decimal(0);

  const cover: PfCover = { cover: row.pfCover ?? 'OUT', employeeOn: row.pfEmployeeOn as HrPfBase, employerOn: row.pfEmployerOn as HrPfBase };
  const all = { ...statutoryOf([...lines, ...typed], none, { pf: cover, esi: false }, used, end), esi: row.esiWages && esiThen(person, old, parts, used) };
  const taken = takenFor(month, slips);
  const added = addedFor(all, taken);

  const those = (counts: (marks: ReturnType<typeof marksOf>) => boolean | null) => money(Prisma.Decimal.max(0, addUp(ofParts.filter((part) => counts(marksOf(part, parts))).map(({ amount }) => amount))));
  const before = addUp([...paid.map(({ amount }) => amount), ...booked.map(({ amount }) => amount.negated())]);
  const line: MonthLine = {
    kind: 'ARREARS', source: 'ARREARS', month, componentId: null, inputId: null, owedId: null, name: `Arrears for ${monthInWords(month)}`, type: 'EARNING', wageGroup: 'FULL', countsForPt: true, taxable: true, amount: arrears,
    detail: {
      of: 'ARREARS', should: money(addUp(lines.map(({ amount }) => amount))), paid: money(before), givenUp: money(givenUp),
      counts: those(({ wageGroup }) => wageGroup !== 'NEVER'), forPt: those(({ countsForPt }) => countsForPt), taxable: those(({ taxable }) => taxable), parts: lineParts(ofParts), withOwners,
    },
  };
  return { lines: [line, ...addedLines(month, all, taken, added, used)], statutory: [{ ...added, law: row.law as Statutory['law'], month }] };
}

/**
 * ESI for a month that was paid: on the pay as it was known at the approval, with the numbers of now. So a raise that was entered after it
 * costs none, and a corrected day does. Null: the pay of then does not go with the numbers of now, and nobody can say it.
 */
function esiThen(person: PayPerson & { entries: readonly PricedEntry[] }, old: OldMonth, parts: Parts, law: readonly LawRow[]): Statutory['esi'] {
  const { approvedAt } = old.slip.run;
  const lines = approvedAt ? knownAt(person.entries, approvedAt) : person.lines;
  const known = shouldBe({ ...person, lines }, parts, old);
  if ('problem' in known) return null;
  const { end } = monthOf(old.month);
  const whole = wholeMonth(lines, parts, law, known.pay.days.at(-1)!.day) as { wages: Decimal };
  return statutoryOf([...known.lines, ...old.typed], whole.wages, { pf: { cover: 'OUT', employeeOn: 'CEILING', employerOn: 'CEILING' }, esi: true }, law, end).esi;
}

/** What a month that is paid still brings: arrears, or pay that was too much. Null: it was paid right. */
export function settle(
  person: PayPerson & { entries: readonly PricedEntry[] }, company: { parts: Parts; law: readonly LawRow[] }, old: OldMonth, slips: readonly StoredSlip[], ownRunId?: string,
): { arrears: Settled } | { overpaid: { month: Date; parts: LinePart[]; open: Decimal } } | { problem: Problem } | null {
  if (person.asPaid?.has(old.month.getTime())) return null;
  const parts = partsThen(company.parts, old.slip.lines);
  const should = shouldBe(person, parts, old, ownRunId);
  if ('problem' in should) return should;
  const differs = difference(should.lines, old);
  if (differs.arrears.gt(0)) return { arrears: arrearsOf(person, old, parts, should.lines, differs, slips, company.law) };
  return differs.overpaid.gt(0) ? { overpaid: { month: old.month, parts: lineParts(differs.parts), open: differs.overpaid } } : null;
}

/**
 * The same with earnings that are typed now for this month, beside those that were paid with it: PF and ESI are worked out on all of them. `added`:
 * what they cost when the month itself brings no arrears.
 */
export function settleWith(
  person: PayPerson & { entries: readonly PricedEntry[] }, company: { parts: Parts; law: readonly LawRow[] }, old: OldMonth, slips: readonly StoredSlip[], typed: readonly MonthLine[], ownRunId?: string,
): { settled: ReturnType<typeof settle>; added: Settled | null } {
  const withThem = { ...old, typed: [...old.typed, ...typed.map((line): SlipLine => ({ ...line, month: null, detail: null }))] };
  const settled = settle(person, company, withThem, slips, ownRunId);
  if (!typed.length || (settled && !('overpaid' in settled))) return { settled, added: null };
  const parts = partsThen(company.parts, old.slip.lines);
  const should = shouldBe(person, parts, old, ownRunId) as OldPay;
  const { lines, statutory } = arrearsOf(person, withThem, parts, should.lines, { arrears: new Prisma.Decimal(0), overpaid: new Prisma.Decimal(0), parts: [] }, slips, company.law);
  return { settled, added: { lines: lines.filter(({ kind }) => kind !== 'ARREARS'), statutory } };
}

/** For the sentence about a month that cannot be worked out again. */
export const oldMonthProblem = ({ text, link }: Problem, month: Date): Problem => ({ code: 'OLD_MONTH', text: `${monthInWords(month)} cannot be worked out again: ${text}`, link });
