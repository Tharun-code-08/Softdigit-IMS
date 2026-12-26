import { type PayslipLineKind, Prisma, type SalaryWageGroup } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';
import type { ClosedDay } from '../../hr-months/pay-days';
import type { RuleValues } from '../../hr-settings/company-rules';
import type { PayMonth } from '../month-pay';
import { dayBefore, daysInclusive, formatDay, parseDay } from '../pay-lines';
import { taxMarks } from '../setup/pay-parts';
import { money } from '../statutory/pay-view';
import { FOR_BOTH, isEarning, type LineDetail, type MonthLine, type PartPay, type Span } from './month-lines';

/**
 * The lines of a payslip for a month whose days come from attendance. No database here. Only what was kept when the month was closed goes
 * in. Each day has its own pay and its own minutes, and every line is rounded once, at the end.
 */

/** How a day of such a month is paid. `cutsLate`: late and early minutes too. */
export type AttendanceRules = { oneDayPay: RuleValues['ONE_DAY_PAY']; cutsLate: boolean };
/**
 * What was kept of somebody. `days`: of the month, and of the last week before it. `esiPays`: ESI pays the maternity leave.
 * `withoutExtras`: a manager, or somebody whose work is travelling, on that day. `paysBefore`: the pay of the last week before the month,
 * when that month took its days from attendance too, so that its last days off are still to be paid. `paidAhead`: those that were paid. `isWeeklyOff`: by the usual shift; null: there is none.
 * `keptAhead`: days off of the month itself that its finished payslip paid before their week ended, because the person was leaving then.
 */
export type ClosedDays = { days: readonly ClosedDay[]; joined: Date | null; left: Date | null; /** Nobody pays a day off or a holiday behind it. */ goneAfter?: Date | null; esiPays: boolean; withoutExtras: (date: string) => boolean; paysBefore: readonly PartPay[]; paidAhead: readonly string[]; keptAhead?: readonly string[]; isWeeklyOff: (date: string) => boolean | null };

type PayHalves = ClosedDay['unpaidHalves'];
const HALF_DAY = 240;
/** The most of a day that is one day's pay of somebody paid by the hour. */
const FULL_DAY = 480;
const FREE_DAY_HOURS = FULL_DAY / 60;
/** For a festival holiday somebody paid by the hour has worked here on so many of the days before it. */
const SERVICE = { days: 30, of: 90 };
/** So that a sum of parts of a day is not cut before it is rounded. */
const Exact = Prisma.Decimal.clone({ precision: 60 });
const exact = (value: Prisma.Decimal.Value) => new Exact(value.toString());
const add = (some: Prisma.Decimal[]) => some.reduce((all, one) => all.plus(one), exact(0));
const total = (some: number[]) => some.reduce((all, one) => all + one, 0);
// 30 digits first: a third added three times is one again then.
const toMoney = (amount: Prisma.Decimal) => roundMoney(new Prisma.Decimal(amount.toDecimalPlaces(30).toFixed()));
const inHours = (minutes: number) => exact(minutes).div(60).toDecimalPlaces(2).toString();

const isMaternity = (day: ClosedDay) => day.leaveKind === 'MATERNITY' && day.paidLeaveHalves > 0;
/** The halves of a day that nobody here pays. */
export const unpaidHalves = (day: ClosedDay, esiPays: boolean): number => day.unpaidHalves + (esiPays && isMaternity(day) ? day.paidLeaveHalves : 0);
/** Whether somebody has to say who pays the maternity leave. */
export const hasMaternity = (days: readonly ClosedDay[]): boolean => days.some(isMaternity);
/** Absent on every working day, without a word: then only the time is paid that was worked all the same, and no day off, holiday or whole part. */
export function isAbsentAllMonth(days: readonly ClosedDay[]): boolean {
  const working = days.filter(({ kind }) => kind === 'SHIFT');
  return working.length > 0 && working.every(({ absentHalves }) => absentHalves === 2);
}

/** Of a last day that was moved to an earlier one: what was closed for the days behind it counts, but nothing is paid for time off among them. */
const isBehind = (day: ClosedDay, { goneAfter }: Pick<ClosedDays, 'goneAfter'>) => !!goneAfter && parseDay(day.date) > goneAfter;
const isFreeBehind = (day: ClosedDay, closed: Pick<ClosedDays, 'goneAfter'>) => day.kind !== 'SHIFT' && isBehind(day, closed);

/** So many days of these the pay goes without. `days`: those on which somebody works here, `employed`: how many that are. */
export const unpaidDaysOf = (days: readonly ClosedDay[], employed: number, esiPays: boolean): number =>
  (isAbsentAllMonth(days) ? employed : total(days.map((day) => unpaidHalves(day, esiPays))) / 2);

/** Minutes of a day that are not paid, at most the whole day. */
function missedOf(day: ClosedDay, { esiPays }: Pick<ClosedDays, 'esiPays'>, { cutsLate }: Pick<AttendanceRules, 'cutsLate'>): number {
  // A day off or a holiday is paid, whoever came late to it.
  if (day.kind !== 'SHIFT') return 0;
  const maternity = esiPays && isMaternity(day) ? (day.dueMinutes * day.paidLeaveHalves) / 2 : 0;
  return Math.min(day.dueMinutes, day.unpaidHalfMinutes + maternity + day.overLimitMinutes + (cutsLate ? day.missedMinutes : 0));
}

const daysLater = (day: Date, count: number) => new Date(day.getTime() + count * 24 * 3600_000);
const weekday = (day: Date) => day.getUTCDay();
/** The Saturday with which the week of a day ends. */
const endOfWeek = (day: Date) => daysLater(day, 6 - weekday(day));

/**
 * By how many days the pay of a month is divided. A day on which the person did not work here yet, or no more, is a day off by the usual
 * shift. Without one it is when the nearest one with the same weekday was. A holiday does not say which one it would have been. Without one it is when it is a Sunday.
 */
export function divisorOf(days: readonly ClosedDay[], month: PayMonth, oneDayPay: AttendanceRules['oneDayPay'], isWeeklyOff: ClosedDays['isWeeklyOff'] = () => null): number {
  if (oneDayPay === 'MONTH_DAYS') return month.days;
  const known = new Map(days.map((day) => [day.date, day.kind]));
  const isOff = (at: number) => {
    const day = new Date(Date.UTC(month.start.getUTCFullYear(), month.start.getUTCMonth(), at));
    const kind = known.get(formatDay(day));
    if (kind) return kind === 'OFF';
    const byShift = isWeeklyOff(formatDay(day));
    if (byShift !== null) return byShift;
    const alike = days.filter(({ date, kind: one }) => one !== 'HOLIDAY' && weekday(parseDay(date)) === weekday(day)).sort((a, b) => Math.abs(Date.parse(a.date) - day.getTime()) - Math.abs(Date.parse(b.date) - day.getTime()));
    return alike.length ? alike[0].kind === 'OFF' : weekday(day) === 0;
  };
  // With only days off there is nothing to divide by.
  return Array.from({ length: month.days }, (_, at) => at + 1).filter((at) => !isOff(at)).length || month.days;
}

/** The first and the last day of the week, from Sunday to Saturday. */
const weekOf = (day: Date) => { const ends = endOfWeek(day); return { starts: daysLater(ends, -6), ends }; };

/**
 * The weekly days off that are paid now: each in the month in which its week ends, when nothing was unpaid on the other days of the week.
 * Days off of the month before are among them, and a festival holiday on a weekly day off that is not paid as a holiday yet. `isAhead`: its week is not over, but the person has left, and nobody comes back for it.
 */
function freeDaysOff({ days: all, goneAfter, esiPays, joined, left, paidAhead, keptAhead = [], isWeeklyOff }: ClosedDays, last: Date, month: PayMonth): { day: ClosedDay; isBefore: boolean; isAhead: boolean }[] {
  const days = all.filter((day) => !isBehind(day, { goneAfter }));
  return days.flatMap((day) => {
    const at = parseDay(day.date);
    const { starts, ends } = weekOf(at);
    const [isBefore, isAhead] = [at < month.start, ends > month.end];
    const isOff = day.kind === 'OFF' || (isUnpaidFestival(day, joined) && isWeeklyOff(day.date) === true);
    if (!isOff || at > last || ends < month.start || paidAhead.includes(day.date)) return [];
    if (isAhead && !(left && left <= month.end) && !keptAhead.includes(day.date)) return [];
    const others = days.filter((other) => other !== day && parseDay(other.date) >= starts && parseDay(other.date) <= ends);
    return others.every((other) => unpaidHalves(other, esiPays) === 0) ? [{ day, isBefore, isAhead }] : [];
  });
}

/** Working days before attendance began, of which HR says what nobody recorded. */
const isUntimed = ({ noAttendance, unpaidHalves, paidLeaveHalves }: ClosedDay) => !!noAttendance && unpaidHalves + paidLeaveHalves < 2;
export const untimedDays = (days: readonly ClosedDay[]): number => days.filter(isUntimed).length;

/**
 * The days with what HR typed for those before attendance began. No number has a date: the unpaid days are the first of them, and the
 * hours are spread evenly over the others, whole minutes and the rest on the first ones.
 */
export function withTyped(days: readonly ClosedDay[], { hours, unpaidDays }: { hours: Prisma.Decimal | null; unpaidDays: Prisma.Decimal }): ClosedDay[] {
  let halves = unpaidDays.times(2).toNumber();
  const taken = days.map((day) => {
    if (!isUntimed(day)) return day;
    const now = Math.min(halves, 2 - day.unpaidHalves - day.paidLeaveHalves);
    halves -= now;
    return { ...day, unpaidHalves: (day.unpaidHalves + now) as PayHalves, unpaidHalfMinutes: day.unpaidHalfMinutes + (day.dueMinutes * now) / 2 };
  });
  // With every one of them unpaid the hours still belong to somebody who worked.
  const worked = taken.some(isUntimed) ? isUntimed : (_: ClosedDay, at: number) => isUntimed(days[at]);
  const [minutes, count] = [(hours ?? exact(0)).times(60).round().toNumber(), taken.filter(worked).length];
  let at = 0;
  return taken.map((day, index) => (worked(day, index) ? { ...day, normalMinutes: day.normalMinutes + Math.floor(minutes / count) + (at++ < minutes % count ? 1 : 0) } : day));
}

/** A festival holiday of somebody paid by the hour who has not worked here for long enough. */
function isUnpaidFestival({ kind, holidayKind, date }: ClosedDay, joined: Date | null): boolean {
  if (kind !== 'HOLIDAY' || holidayKind !== 'FESTIVAL') return false;
  const before = dayBefore(parseDay(date));
  const earliest = daysLater(before, 1 - SERVICE.of);
  const from = joined && joined > earliest ? joined : earliest;
  return from > before || daysInclusive(from, before) < SERVICE.days;
}

/** What somebody paid by the hour gets for time off on a day of the month, in minutes. Days off come from freeDaysOff. */
function freeMinutes(day: ClosedDay, { joined, esiPays }: ClosedDays): number {
  const leave = isMaternity(day) && esiPays ? 0 : Math.min(HALF_DAY, day.dueMinutes / 2) * day.paidLeaveHalves;
  if (day.kind !== 'HOLIDAY') return leave;
  return isUnpaidFestival(day, joined) ? 0 : Math.min(FULL_DAY, day.dueMinutes);
}

/** The numbers behind the pay of such a month, for the page that shows them in place of what is typed. */
export type ClosedSums = { unpaidDays: number; missedMinutes: number; normalMinutes: number; permissionMinutes: number; extraMinutes: number; holidaysWorked: number; isAbsent: boolean };
export function closedSums(closed: ClosedDays, { first, last }: Span, rules: Pick<AttendanceRules, 'cutsLate'>): ClosedSums {
  const days = closed.days.filter(({ date }) => date >= formatDay(first) && date <= formatDay(last));
  const sumOf = (of: (day: ClosedDay) => number) => total(days.map(of));
  return {
    unpaidDays: sumOf((day) => unpaidHalves(day, closed.esiPays)) / 2, missedMinutes: sumOf((day) => missedOf(day, closed, rules)), normalMinutes: sumOf(({ normalMinutes }) => normalMinutes),
    permissionMinutes: sumOf(({ permissionMinutes }) => permissionMinutes), extraMinutes: sumOf(({ extraMinutes }) => extraMinutes), holidaysWorked: sumOf(({ holidayHalves }) => holidayHalves) / 2, isAbsent: isAbsentAllMonth(days),
  };
}

type Rated = { day: ClosedDay; perMonth: Prisma.Decimal; perHour: Prisma.Decimal };

/** Extra time in a month without a normal hour on the days that are paid per month: there is nothing to divide their pay by. */
export function hasExtraWithoutHours(pays: readonly PartPay[], closed: ClosedDays, employed: Span): boolean {
  const days = ratedDays(pays, closed, employed).filter(({ perMonth }) => !perMonth.isZero());
  return total(days.map(({ day }) => day.extraMinutes)) > 0 && total(days.map(({ day }) => day.normalMinutes)) <= 0;
}

/** Of each part what it pays on a day, or null. */
const amountOn = ({ amounts }: PartPay, day: Date): Prisma.Decimal | null => amounts.find(({ from, to }) => from <= day && day <= to)?.amount ?? null;
/** The days of the month on which the person works here, with all earnings of that day. */
function ratedDays(pays: readonly PartPay[], { days }: ClosedDays, { first, last }: Span): Rated[] {
  const earnings = pays.filter(isEarning);
  return days.filter(({ date }) => date >= formatDay(first) && date <= formatDay(last)).map((day) => {
    const of = (payType: PartPay['payType']) => add(earnings.filter((pay) => pay.payType === payType).map((pay) => exact(amountOn(pay, parseDay(day.date)) ?? 0)));
    return { day, perMonth: of('MONTHLY'), perHour: of('HOURLY') };
  });
}

/** For pay and days in which personMonth finds nothing to put right. */
export function closedMonthPay(pays: readonly PartPay[], closed: ClosedDays, employed: Span, month: PayMonth, rules: AttendanceRules): MonthLine[] {
  const rated = ratedDays(pays, closed, employed);
  const days = rated.map(({ day }) => day);
  const divisor = divisorOf(days, month, rules.oneDayPay, closed.isWeeklyOff);
  const isAbsent = isAbsentAllMonth(days);
  const unpaidDays = unpaidDaysOf(days, daysInclusive(employed.first, employed.last), closed.esiPays);
  const span = { from: formatDay(employed.first), to: formatDay(employed.last) };
  // Said on the payslip, because another answer for a later leave changes nothing of this month. Leave in the last week before it decides a day off that is paid here.
  const byEsi = closed.esiPays && hasMaternity(closed.days) ? { esiPays: true as const } : {};
  const piecesOf = ({ amounts }: PartPay) => amounts.map(({ from, to, amount }) => ({ from: formatDay(from), to: formatDay(to), amount: money(amount) }));
  const ofPart = (pay: PartPay, amount: Prisma.Decimal, detail: LineDetail | null): MonthLine => {
    const { id, name, type, kind, wageGroup } = pay.part;
    return { kind: kind as PayslipLineKind, source: 'PAY', componentId: id, inputId: null, owedId: null, name, type, wageGroup, ...taxMarks(pay.part), amount, detail };
  };

  const monthly = (pay: PartPay) => {
    const own = days.flatMap((day) => { const amount = amountOn(pay, parseDay(day.date)); return amount && (rules.oneDayPay === 'MONTH_DAYS' || day.kind !== 'OFF') ? [{ day, amount: exact(amount), missed: missedOf(day, closed, rules) }] : []; });
    const full = add(own.map(({ amount }) => amount)).div(divisor);
    const byDay = add(own.map(({ day, amount, missed }) => amount.times(missed).div(day.dueMinutes || 1))).div(divisor);
    const working = own.filter(({ day }) => day.kind === 'SHIFT');
    const [missed, due] = [total(working.map((one) => one.missed)), total(working.map(({ day }) => day.dueMinutes))];
    // Days are not equally long, and nobody loses more pay than the time that was missed.
    const most = due ? full.times(missed).div(due) : exact(0);
    const isCapped = byDay.gt(most);
    const { reducedForUnpaid: reduced } = pay.part;
    // Of a month of absence only what was worked, on whatever day, and nothing of a part that is otherwise paid in full.
    const worked = add(days.map((day) => exact(amountOn(pay, parseDay(day.date)) ?? 0).times(day.normalMinutes).div(day.dueMinutes || FULL_DAY))).div(divisor);
    // An unpaid day makes this part no smaller, but a day on which nobody worked behind the last one is none of the work here.
    const goneOf = (day: ClosedDay) => (isFreeBehind(day, closed) ? 1 : !reduced && isBehind(day, closed) ? unpaidHalves(day, closed.esiPays) / 2 : 0);
    const behind = add(own.map(({ day, amount }) => amount.times(goneOf(day)))).div(divisor);
    const paid = isAbsent ? (reduced ? worked : exact(0)) : reduced ? full.minus(isCapped ? most : byDay).minus(behind) : full.minus(behind);
    return ofPart(pay, toMoney(paid), {
      of: 'MONTH', amounts: piecesOf(pay), monthDays: month.days, employed: span, unpaidDays: String(unpaidDays), reduced, closed: { divisor, cutMinutes: missed, isCapped: reduced && isCapped, isAbsent, ...rules, ...byEsi },
    });
  };

  const daysOff = freeDaysOff(closed, employed.last, month).filter(({ day }) => !closed.withoutExtras(day.date));
  const hourly = (pay: PartPay) => {
    const own = days.flatMap((day) => { const amount = amountOn(pay, parseDay(day.date)); return amount ? [{ day, rate: exact(amount) }] : []; });
    const free = (day: ClosedDay) => (isAbsent || closed.withoutExtras(day.date) || isFreeBehind(day, closed) ? 0 : freeMinutes(day, closed));
    const off = (isAbsent ? [] : daysOff).flatMap(({ day, isBefore, isAhead }) => { const amount = isBefore ? null : amountOn(pay, parseDay(day.date)); return amount ? [{ date: day.date, isAhead, minutes: Math.min(FULL_DAY, day.dueMinutes), rate: exact(amount) }] : []; });
    const paidAhead = off.filter(({ isAhead }) => isAhead).map(({ date }) => date);
    const worked = total(own.map(({ day }) => day.normalMinutes + day.permissionMinutes));
    const freeTime = total(own.map(({ day }) => free(day))) + total(off.map(({ minutes }) => minutes));
    const paid = add([...own.map(({ day, rate }) => rate.times(day.normalMinutes + day.permissionMinutes + free(day))), ...off.map(({ minutes, rate }) => rate.times(minutes))]).div(60);
    const rate = worked + freeTime > 0 ? paid.times(60).div(worked + freeTime) : add(own.map((one) => one.rate)).div(own.length || 1);
    return ofPart(pay, toMoney(paid), {
      of: 'HOURS', amounts: piecesOf(pay), employed: span, hours: inHours(worked), freeDays: exact(freeTime).div(FULL_DAY).toDecimalPlaces(2).toString(), freeDayHours: FREE_DAY_HOURS, rate: money(toMoney(rate)), closed: true, ...byEsi, ...(paidAhead.length && { paidAhead }),
    });
  };

  const lines = pays.map((pay) => {
    if (!isEarning(pay)) return ofPart(pay, pay.amounts.at(-1)!.amount, null);
    return pay.payType === 'HOURLY' ? hourly(pay) : monthly(pay);
  });
  // By the pay of that day, however the person is paid now.
  const ofBefore = daysOff.filter(({ isBefore }) => isBefore).flatMap(({ day }) => closed.paysBefore.filter((pay) => isEarning(pay) && pay.payType === 'HOURLY').flatMap((pay) => {
    const rate = amountOn(pay, parseDay(day.date));
    const minutes = Math.min(FULL_DAY, day.dueMinutes);
    return rate ? [ofPart(pay, toMoney(exact(rate).times(minutes).div(60)), { of: 'DAY_OFF', date: day.date, hours: inHours(minutes), rate: money(rate) })] : [];
  }));
  return [...lines, ...ofBefore, ...extraTime(lines, rated), ...holidayWork(rated, divisor, isAbsent)];
}

const byRule = (kind: 'EXTRA_TIME' | 'HOLIDAY_WORK', wageGroup: SalaryWageGroup, name: string, amount: Prisma.Decimal, detail: LineDetail): MonthLine =>
  ({ kind, source: 'RULE', componentId: null, inputId: null, owedId: null, name, type: 'EARNING', wageGroup, ...FOR_BOTH, amount, detail });

/** Twice the pay of an hour: of a day per month the pay of the month divided by its normal hours, of a day per hour the rate of that day. */
function extraTime(lines: readonly MonthLine[], rated: readonly Rated[]): MonthLine[] {
  const minutes = total(rated.map(({ day }) => day.extraMinutes));
  if (minutes <= 0) return [];
  const perMonth = rated.filter((one) => !one.perMonth.isZero());
  const [normal, extra] = [total(perMonth.map(({ day }) => day.normalMinutes)), total(perMonth.map(({ day }) => day.extraMinutes))];
  const pay = add(lines.filter(({ detail }) => detail?.of === 'MONTH').map(({ amount }) => exact(amount)));
  const ofMonth = extra > 0 ? pay.times(extra).times(2).div(normal) : exact(0);
  const perHour = add(rated.map((one) => one.perHour.times(one.day.extraMinutes))).div(60);
  return [byRule('EXTRA_TIME', 'ALLOWANCE', 'Extra time', toMoney(ofMonth.plus(perHour.times(2))), {
    of: 'EXTRA', pay: money(toMoney(extra > 0 ? pay : exact(0))), rate: money(toMoney(perHour.times(60).div(minutes))), hours: inHours(extra > 0 ? normal : total(rated.map(({ day }) => day.normalMinutes))), extraHours: inHours(minutes), closed: true,
  })];
}

/**
 * One whole day's pay on top, however short the work was: the choice was double pay for that day. By the hour every minute of longer work
 * counts. In a month of absence only the time worked is paid.
 */
function holidayWork(rated: readonly Rated[], divisor: number, isAbsent: boolean): MonthLine[] {
  const worked = rated.filter(({ day }) => day.holidayHalves === 2);
  if (!worked.length) return [];
  const paid = add(worked.map(({ day, perMonth, perHour }) => {
    const minutes = day.holidayMinutes ?? 0;
    if (isAbsent) return perMonth.div(divisor).times(minutes).div(day.dueMinutes || FULL_DAY).plus(perHour.times(minutes).div(60));
    return perMonth.div(divisor).plus(perHour.times(Math.max(Math.min(FULL_DAY, day.dueMinutes), minutes)).div(60));
  }));
  return [byRule('HOLIDAY_WORK', 'FULL', 'Work on a holiday', toMoney(paid), { of: 'HOLIDAY', dayPay: money(toMoney(paid.div(worked.length))), days: String(worked.length) })];
}
