import { type HrPayInputKind, type HrPfMissedPayer, type PayslipLineKind, type PayslipLineSource, type PayType, Prisma, type SalaryComponent, type SalaryComponentType, type SalaryWageGroup } from '@prisma/client';
import { idempotencyFingerprint } from '../../../common/utils/idempotency';
import { roundMoney } from '../../../common/utils/money';
import type { RuleValues } from '../../hr-settings/company-rules';
import type { PayMonth } from '../month-pay';
import { amountsOn, type PricedLine, type PricedPart } from '../pay-amounts';
import { dayAfter, dayBefore, daysInclusive, formatDay } from '../pay-lines';
import { type MarkedPart, taxMarks } from '../setup/pay-parts';
import { monthText } from '../pay-months';
import { money } from '../statutory/pay-view';
import type { Statutory } from './statutory';
import type { MonthInput, TypedDays } from './typed-inputs';

/**
 * The lines of a payslip for a month whose days were typed. No database here. Sums are exact, and every line is divided once and
 * rounded once, at the end.
 */

/** A free day, or one day's pay, of somebody paid by the hour. */
const HOURS_A_DAY = 8;

export type MonthPart = PricedPart & MarkedPart & Pick<SalaryComponent, 'reducedForUnpaid'>;
/** The days of the month on which somebody works here, both included. */
export type Span = { first: Date; last: Date };
/** Days in a row with the same amount. */
type Amounts = { from: Date; to: Date; amount: Prisma.Decimal };
/** What a part pays in a month. One that is paid per month and per hour in the same month is there twice. */
export type PartPay = { part: MonthPart; payType: PayType; amounts: Amounts[] };

/** Amounts as "18000.00", numbers as they were typed. */
type Piece = { from: string; to: string; amount: string };
/**
 * Behind the pay of a month whose days come from attendance. `divisor`: so many days the pay of the month is divided by. `cutMinutes`: not
 * worked and not paid. `isCapped`: less was cut than day by day, because no more may be cut than the time that was missed. `isAbsent`:
 * absent on every working day, so only what was worked is paid. `oneDayPay`, `cutsLate`: the settings that counted, by which the month is
 * worked out again later, whatever they are then. `esiPays`: ESI paid the maternity leave in it.
 */
export type ClosedMonth = { divisor: number; cutMinutes: number; isCapped: boolean; isAbsent: boolean; oneDayPay: RuleValues['ONE_DAY_PAY']; cutsLate: boolean; esiPays?: true };
type Days = { from: string; to: string };
/** What one part of the pay has in a difference, which can be below 0. `kind`: tells apart what is no part of the pay, such as extra time. */
export type LinePart = { componentId: string | null; kind: PayslipLineKind; name: string; amount: string };
export type LineDetail =
  | { of: 'MONTH'; amounts: Piece[]; monthDays: number; employed: Days; unpaidDays: string; reduced: boolean; closed?: ClosedMonth }
  /** `rate`: the average an hour, for the hours and for the free days. `freeDayHours`: so many hours a free day counts. */
  | { of: 'HOURS'; amounts: Piece[]; employed: Days; hours: string; freeDays: string; freeDayHours: number; rate: string; closed?: true; esiPays?: true; /** Days off that were paid before their week ended, because the person left. */ paidAhead?: string[] }
  /** A weekly day off of the month before, whose week ended in this one. */
  | { of: 'DAY_OFF'; date: string; hours: string; rate: string }
  /** `pay`: the earnings per month. `rate`: those per hour. Extra time is paid at twice the two together. */
  | { of: 'EXTRA'; pay: string; rate: string; hours: string; extraHours: string; closed?: true }
  | { of: 'HOLIDAY'; dayPay: string; days: string }
  /** CEILING: only so much of the wages counts. FULL_PAY: the employee pays on more than that. */
  | { of: 'PF'; percent: number; wages: string; on: 'WAGES' | 'CEILING' | 'FULL_PAY'; /** What other runs took for the same month, when they took something. */ before?: string }
  | { of: 'ESI'; percent: number; wages: string; before?: string }
  /**
   * `income`: of half of the tax year before, in whole rupees. `taken`: before this month. `law`: the first day of each value that was
   * used. Without an amount and what was taken the line says only what this month takes: the others are for the Owner alone.
   */
  | { of: 'PROFESSIONAL_TAX'; halfYear: string; place: { id: string; name: string }; income: number | null; amount: number | null; taken: string | null; chosen: boolean; law: { [key: string]: string } }
  /** What is missing of PF of an earlier month: the share of the employee, and what the company pays in each case. */
  | { of: 'PF_MISSED'; month: string; wages: string; employee: string; pension: string; employer: string; insurance: string; paidBy: HrPfMissedPayer; consent: string | null }
  /** Unused leave: the pay of the months from `from` to `to`, by the days worked in them. Null: of the last month before them with work. */
  | { of: 'LEAVE'; days: string; pay: string; worked: string; from: string | null; to: string | null }
  /** A deduction that did not fit whole into so many percent of the pay. Null: this run takes no such deduction. */
  | { of: 'CUT'; asked: string; left: string; percent: number | null }
  /** What an earlier month left over: so much was open, and so much still is. */
  | { of: 'OWED'; month: string; open: string; left: string }
  /**
   * What an earlier month was paid too little. `paid`: without what counts as overpaid already. `givenUp`: what the company does not pay
   * again. `counts`, `forPt`, `taxable`: how much of it is pay for the limit of the deductions, for professional tax and for income tax.
   * `withOwners`: a run of the Owner's had a part in it.
   */
  | { of: 'ARREARS'; should: string; paid: string; givenUp: string; counts: string; forPt: string; taxable: string; parts: LinePart[]; withOwners: boolean }
  /** `open`: before this payslip. `asked`: what the plan takes from this pay. */
  | { of: 'ADVANCE'; givenOn: string; open: string; asked: string; left: string }
  /** `found`: this run is the first to say that it was too much. `parts`: of all of it, also when a part of it is taken already. */
  | { of: 'OVERPAID'; month: string; open: string; left: string; found: boolean; parts: LinePart[] };
type WithNulls<T, K extends string> = T extends unknown ? { [P in keyof T]: P extends K ? T[P] | null : T[P] } : never;
/** As an answer has it: null where the reader is not told a number. */
export type ShownDetail = WithNulls<LineDetail, 'should' | 'paid' | 'wages' | 'before'>;
export type MonthLine = {
  kind: PayslipLineKind; source: PayslipLineSource; componentId: string | null; inputId: string | null; owedId: string | null;
  name: string; type: SalaryComponentType; amount: Prisma.Decimal; detail: LineDetail | null;
  /** How an earning counts for PF and ESI; null for a deduction. */
  wageGroup: SalaryWageGroup | null;
  /** Whether an earning counts for professional tax, and whether it is taxable pay; null for a deduction. */
  countsForPt: boolean | null;
  taxable: boolean | null;
  /** The first of the earlier month that it settles. Only with the source ARREARS. */
  month?: Date;
};
export const FOR_BOTH = { countsForPt: true, taxable: true } as const;
/** The marks of a deduction. */
export const NO_MARKS = { countsForPt: null, taxable: null } as const;

/** How what is no part of the pay counts for PF and ESI. */
export const RULE_GROUPS = { EXTRA_TIME: 'ALLOWANCE', HOLIDAY_WORK: 'FULL' } as const satisfies Partial<Record<PayslipLineKind, SalaryWageGroup>>;

/** The days cut where a line begins or ends: on all days of a piece the same is paid. A run looks at thousands of months, and most have one piece. */
function alikeDays(lines: readonly PricedLine[], { first, last }: Span): { from: Date; to: Date }[] {
  const starts = new Set([first.getTime()]);
  for (const { effectiveFrom, effectiveTo } of lines) for (const day of [effectiveFrom, ...(effectiveTo ? [dayAfter(effectiveTo)] : [])]) if (day > first && day <= last) starts.add(day.getTime());
  const inOrder = [...starts].sort((a, b) => a - b).map((time) => new Date(time));
  return inOrder.map((from, at) => ({ from, to: at + 1 < inOrder.length ? dayBefore(inOrder[at + 1]) : last }));
}

/** Every part that is paid on one of the days, in the order in which it is first paid. */
export function partPays(lines: readonly PricedLine[], parts: ReadonlyMap<string, MonthPart>, { first, last }: Span): PartPay[] {
  const pays = new Map<string, PartPay>();
  for (const { from, to } of alikeDays(lines, { first, last })) {
    for (const { part: { id }, amount, payType } of amountsOn(lines, parts, from)) {
      const key = `${id} ${payType}`;
      const pay = pays.get(key) ?? { part: parts.get(id)!, payType, amounts: [] };
      pays.set(key, pay);
      const before = pay.amounts.at(-1);
      if (before?.amount.eq(amount) && before.to.getTime() === dayBefore(from).getTime()) before.to = to;
      else pay.amounts.push({ from, to, amount });
    }
  }
  return [...pays.values()];
}

/** A sum that is not divided yet. */
type Fraction = { top: Prisma.Decimal; bottom: Prisma.Decimal.Value };
const plus = (a: Fraction, b: Fraction): Fraction => ({ top: a.top.times(b.bottom).plus(b.top.times(a.bottom)), bottom: new Prisma.Decimal(a.bottom).times(b.bottom) });
const rounded = ({ top, bottom }: Fraction, times: Prisma.Decimal.Value = 1) => roundMoney(top.times(times).div(bottom));

export const sum = (amounts: Prisma.Decimal[]) => amounts.reduce((all, amount) => all.plus(amount), new Prisma.Decimal(0));
/** The amounts of all days added up. */
const allDays = (pays: readonly PartPay[]) => sum(pays.flatMap(({ amounts }) => amounts.map(({ from, to, amount }) => amount.times(daysInclusive(from, to)))));
export const isEarning = ({ part }: PartPay) => part.type === 'EARNING';

/** On how many days one of these is paid. */
function daysPaid(pays: readonly PartPay[]): number {
  const days = new Set<number>();
  for (const { amounts } of pays) for (const { from, to } of amounts) for (let day = from; day <= to; day = dayAfter(day)) days.add(day.getTime());
  return days.size;
}

/** The lines of the pay itself, and extra time and work on a holiday. For pay in which personMonth finds nothing to put right. */
export function monthPay(pays: readonly PartPay[], days: TypedDays, employed: Span, month: PayMonth): MonthLine[] {
  const { unpaidDays, extraHours, holidaysWorked, freeDays } = days;
  const hours = days.hours ?? new Prisma.Decimal(0);
  const employedDays = daysInclusive(employed.first, employed.last);
  const [perMonth, perHour] = (['MONTHLY', 'HOURLY'] as const).map((payType) => pays.filter((pay) => isEarning(pay) && pay.payType === payType));
  const hourlyDays = daysPaid(perHour);
  const span = { from: formatDay(employed.first), to: formatDay(employed.last) };
  const piecesOf = ({ amounts }: PartPay) => amounts.map(({ from, to, amount }) => ({ from: formatDay(from), to: formatDay(to), amount: money(amount) }));

  const ofPart = (pay: PartPay, amount: Prisma.Decimal, detail: LineDetail | null): MonthLine => {
    const { id, name, type, kind, wageGroup } = pay.part;
    return { kind: kind as PayslipLineKind, source: 'PAY', componentId: id, inputId: null, owedId: null, name, type, wageGroup, ...taxMarks(pay.part), amount, detail };
  };
  const monthly = (pay: PartPay) => {
    const { reducedForUnpaid: reduced } = pay.part;
    // Somebody without a single paid day gets nothing at all, so then every part is reduced.
    const isWhole = !reduced && unpaidDays.lt(employedDays);
    const paid = isWhole ? new Prisma.Decimal(employedDays) : unpaidDays.negated().plus(employedDays);
    const amount = rounded({ top: allDays([pay]).times(paid), bottom: employedDays * month.days });
    return ofPart(pay, amount, { of: 'MONTH', amounts: piecesOf(pay), monthDays: month.days, employed: span, unpaidDays: unpaidDays.toString(), reduced });
  };
  const hourly = (pay: PartPay) => {
    const average = { top: allDays([pay]), bottom: hourlyDays };
    const amount = rounded(average, freeDays.times(HOURS_A_DAY).plus(hours));
    return ofPart(pay, amount, {
      of: 'HOURS', amounts: piecesOf(pay), employed: span, hours: hours.toString(), freeDays: freeDays.toString(), freeDayHours: HOURS_A_DAY, rate: money(rounded(average)),
    });
  };
  const deduction = (pay: PartPay) => ofPart(pay, pay.amounts.at(-1)!.amount, null);
  const lines = pays.map((pay) => (isEarning(pay) ? (pay.payType === 'HOURLY' ? hourly(pay) : monthly(pay)) : deduction(pay)));

  const none: Fraction = { top: new Prisma.Decimal(0), bottom: 1 };
  const byRule = (kind: keyof typeof RULE_GROUPS, name: string, amount: Prisma.Decimal, detail: LineDetail): MonthLine =>
    ({ kind, source: 'RULE', componentId: null, inputId: null, owedId: null, name, type: 'EARNING', wageGroup: RULE_GROUPS[kind], ...FOR_BOTH, amount, detail });
  /** The average of the days on which it is paid. */
  const rate = hourlyDays ? { top: allDays(perHour), bottom: hourlyDays } : none;
  if (extraHours.gt(0)) {
    const pay = sum(lines.filter(({ detail }) => detail?.of === 'MONTH').map(({ amount }) => amount));
    const anHour = plus(perMonth.length ? { top: pay, bottom: hours } : none, rate);
    lines.push(byRule('EXTRA_TIME', 'Extra time', rounded(anHour, extraHours.times(2)), { of: 'EXTRA', pay: money(pay), rate: money(rounded(rate)), hours: hours.toString(), extraHours: extraHours.toString() }));
  }
  if (holidaysWorked.gt(0)) {
    const aDay = plus({ top: allDays(perMonth), bottom: employedDays * month.days }, { ...rate, top: rate.top.times(HOURS_A_DAY) });
    lines.push(byRule('HOLIDAY_WORK', 'Work on a holiday', rounded(aDay, holidaysWorked), { of: 'HOLIDAY', dayPay: money(rounded(aDay)), days: holidaysWorked.toString() }));
  }
  return lines;
}

/** Amounts that are no part of the pay. */
const WITHOUT_PART: Partial<Record<HrPayInputKind, Pick<MonthLine, 'name' | 'type' | 'wageGroup' | 'countsForPt' | 'taxable'>>> = {
  NOTICE_PAY: { name: 'Notice pay', type: 'EARNING', wageGroup: 'NEVER', ...FOR_BOTH },
  GRATUITY: { name: 'Gratuity', type: 'EARNING', wageGroup: 'NEVER', countsForPt: false, taxable: true },
  ARREARS_BY_HAND: { name: 'Arrears', type: 'EARNING', wageGroup: 'FULL', ...FOR_BOTH },
  INCOME_TAX: { name: 'Income tax', type: 'DEDUCTION', wageGroup: null, ...NO_MARKS },
  COURT_ORDER: { name: 'Court order', type: 'DEDUCTION', wageGroup: null, ...NO_MARKS },
};

/** The amounts that were typed for the month, in the order in which they were typed. */
export function typedLines(inputs: readonly MonthInput[], parts: ReadonlyMap<string, MonthPart>): MonthLine[] {
  const inOrder = [...inputs].sort((a, b) => a.enteredAt.getTime() - b.enteredAt.getTime() || (a.id < b.id ? -1 : 1));
  return inOrder.flatMap(({ id: inputId, kind, componentId, amount }): MonthLine[] => {
    // These two are only numbers for the unused leave.
    if (!amount || kind === 'PAY_BEFORE' || kind === 'EARLIER_PAY') return [];
    const typed = { source: 'INPUT', inputId, componentId, owedId: null, amount, detail: null } as const;
    const withoutPart = WITHOUT_PART[kind];
    if (withoutPart) return [{ ...typed, ...withoutPart, kind: kind as PayslipLineKind }];
    const part = parts.get(componentId!)!;
    const { name, type, wageGroup, kind: partKind } = part;
    return [{ ...typed, kind: partKind as PayslipLineKind, name, type, wageGroup, ...taxMarks(part) }];
  });
}

/** The settings that a run was calculated with. */
export type RunRules = { DAYS_FROM: 'TYPED' } | { DAYS_FROM: 'ATTENDANCE'; ONE_DAY_PAY: RuleValues['ONE_DAY_PAY']; CUT_LATE: boolean };
/** How the wages for PF and ESI are worked out: all pay is the cash pay of the month. */
export const WAGE_METHOD = 'CASH_PAY_1';

/** The same for the same payslip. Every number that counted stands in a line or in `statutory`, so with another one it is out of date. `slip`: which month it is for, and whether it has the pay of that month. */
export function calcHash(rules: RunRules, lines: readonly MonthLine[], statutory: Statutory | readonly Statutory[], slip?: { month: string; holdsMonth: boolean }): string {
  return idempotencyFingerprint({
    rules, wageMethod: WAGE_METHOD, slip, lines: lines.map(({ amount, month, ...line }) => idempotencyFingerprint({ ...line, amount: money(amount), month: month && monthText(month) })).sort(),
    // Its amounts become texts.
    statutory: JSON.parse(JSON.stringify(statutory)) as unknown,
  });
}
