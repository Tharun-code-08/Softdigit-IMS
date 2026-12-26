import { type PayslipLineKind, type PayslipLineSource, type PayType, Prisma, type SalaryComponent, type SalaryComponentType } from '@prisma/client';
import { idempotencyFingerprint } from '../../../common/utils/idempotency';
import { roundMoney } from '../../../common/utils/money';
import type { PayMonth } from '../month-pay';
import { amountsOn, type PricedLine, type PricedPart } from '../pay-amounts';
import { dayAfter, dayBefore, daysInclusive, formatDay } from '../pay-lines';
import { money } from '../statutory/pay-view';
import type { MonthInput, TypedDays } from './typed-inputs';

/**
 * The lines of a payslip for a month whose days were typed. No database here. Sums are exact, and every line is divided once and
 * rounded once, at the end.
 */

/** A free day, or one day's pay, of somebody paid by the hour. */
const HOURS_A_DAY = 8;

export type MonthPart = PricedPart & Pick<SalaryComponent, 'kind' | 'reducedForUnpaid'>;
/** The days of the month on which somebody works here, both included. */
export type Span = { first: Date; last: Date };
/** Days in a row with the same amount. */
type Amounts = { from: Date; to: Date; amount: Prisma.Decimal };
/** What a part pays in a month. One that is paid per month and per hour in the same month is there twice. */
export type PartPay = { part: MonthPart; payType: PayType; amounts: Amounts[] };

/** Amounts as "18000.00", numbers as they were typed. */
type Piece = { from: string; to: string; amount: string };
type Days = { from: string; to: string };
export type LineDetail =
  | { of: 'MONTH'; amounts: Piece[]; monthDays: number; employed: Days; unpaidDays: string; reduced: boolean }
  /** `rate`: the average an hour, for the hours and for the free days. `freeDayHours`: so many hours a free day counts. */
  | { of: 'HOURS'; amounts: Piece[]; employed: Days; hours: string; freeDays: string; freeDayHours: number; rate: string }
  /** `pay`: the earnings per month. `rate`: those per hour. Extra time is paid at twice the two together. */
  | { of: 'EXTRA'; pay: string; rate: string; hours: string; extraHours: string }
  | { of: 'HOLIDAY'; dayPay: string; days: string };
export type MonthLine = {
  kind: PayslipLineKind; source: PayslipLineSource; componentId: string | null; inputId: string | null;
  name: string; type: SalaryComponentType; amount: Prisma.Decimal; detail: LineDetail | null;
};

/** Every part that is paid on one of the days, in the order in which it is first paid. */
export function partPays(lines: readonly PricedLine[], parts: ReadonlyMap<string, MonthPart>, { first, last }: Span): PartPay[] {
  const pays = new Map<string, PartPay>();
  for (let day = first; day <= last; day = dayAfter(day)) {
    for (const { part: { id }, amount, payType } of amountsOn(lines, parts, day)) {
      const key = `${id} ${payType}`;
      const pay = pays.get(key) ?? { part: parts.get(id)!, payType, amounts: [] };
      pays.set(key, pay);
      const before = pay.amounts.at(-1);
      if (before?.amount.eq(amount) && before.to.getTime() === dayBefore(day).getTime()) before.to = day;
      else pay.amounts.push({ from: day, to: day, amount });
    }
  }
  return [...pays.values()];
}

/** A sum that is not divided yet. */
type Fraction = { top: Prisma.Decimal; bottom: Prisma.Decimal.Value };
const plus = (a: Fraction, b: Fraction): Fraction => ({ top: a.top.times(b.bottom).plus(b.top.times(a.bottom)), bottom: new Prisma.Decimal(a.bottom).times(b.bottom) });
const rounded = ({ top, bottom }: Fraction, times: Prisma.Decimal.Value = 1) => roundMoney(top.times(times).div(bottom));

const sum = (amounts: Prisma.Decimal[]) => amounts.reduce((all, amount) => all.plus(amount), new Prisma.Decimal(0));
/** The amounts of all days added up. */
const allDays = (pays: readonly PartPay[]) => sum(pays.flatMap(({ amounts }) => amounts.map(({ from, to, amount }) => amount.times(daysInclusive(from, to)))));
const isEarning = ({ part }: PartPay) => part.type === 'EARNING';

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
    const { id, name, type, kind } = pay.part;
    return { kind: kind as PayslipLineKind, source: 'PAY', componentId: id, inputId: null, name, type, amount, detail };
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
  const byRule = (kind: 'EXTRA_TIME' | 'HOLIDAY_WORK', name: string, amount: Prisma.Decimal, detail: LineDetail): MonthLine =>
    ({ kind, source: 'RULE', componentId: null, inputId: null, name, type: 'EARNING', amount, detail });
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

/** The amounts that were typed for the month, in the order in which they were typed. */
export function typedLines(inputs: readonly MonthInput[], parts: ReadonlyMap<string, MonthPart>): MonthLine[] {
  const inOrder = [...inputs].sort((a, b) => a.enteredAt.getTime() - b.enteredAt.getTime() || (a.id < b.id ? -1 : 1));
  return inOrder.flatMap(({ id: inputId, kind, componentId, amount }): MonthLine[] => {
    if (!amount) return [];
    const typed = { source: 'INPUT', inputId, amount, detail: null } as const;
    if (kind === 'ARREARS_BY_HAND') return [{ ...typed, kind, componentId: null, name: 'Arrears', type: 'EARNING' }];
    const part = parts.get(componentId!)!;
    return [{ ...typed, kind: part.kind as PayslipLineKind, componentId, name: part.name, type: part.type }];
  });
}

/** The settings that a run was calculated with. */
export type RunRules = { DAYS_FROM: 'TYPED' };

/** The same for the same payslip. Every number that counted stands in a line, so with another one it is out of date. */
export function calcHash(rules: RunRules, lines: readonly MonthLine[]): string {
  return idempotencyFingerprint({ rules, lines: lines.map(({ amount, ...line }) => idempotencyFingerprint({ ...line, amount: money(amount) })).sort() });
}
