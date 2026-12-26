import type { Prisma } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';
import type { Employment } from '../../hr-setup/roster-day';
import { pricedLines } from '../pay-amounts';
import { formatDay } from '../pay-lines';
import { monthText } from '../pay-months';
import type { PayCompany, PayPerson } from './cover-facts';
import { lineOf, type Open } from './covers';
import { wholeMonth, withoutKind } from './wages';

/** What the pages show about the pay of a person and about PF and ESI. No database here. */
export const money = (amount: Prisma.Decimal): string => roundMoney(amount).toFixed(2);

/** The day itself, or the nearest one on which the person works here. */
export function dayHere({ joiningDate, exitDate }: Employment, day: Date): Date {
  if (joiningDate && joiningDate > day) return joiningDate;
  return exitDate && exitDate < day ? exitDate : day;
}

/** The pay of a whole month as it is on a day, and the parts that nobody has given a kind yet: with one of them no sum is right. */
export function fullMonth(person: PayPerson, { parts, law }: PayCompany, on: Date) {
  const day = dayHere(person, on);
  const lines = pricedLines(person.entries);
  const month = wholeMonth(lines, parts, law, day);
  return {
    wholeMonth: typeof month === 'string' ? null : { day: formatDay(day), pay: money(month.pay), wages: month.wages && money(month.wages), hours: month.hours },
    withoutKind: withoutKind(lines, parts, day).map(({ name }) => name),
  };
}

export const shownOpen = <K>(open: Open<K> | null) => open && { month: monthText(open.month), cover: open.cover, until: open.until && formatDay(open.until), why: open.why, asksBefore: !!open.asksBefore };

export type DecisionState = 'PAST' | 'CURRENT' | 'COMING';
/** The decisions, the newest first, each with whether it is the one that holds in a month. */
export function decisions<T extends { month: Date }>(covers: readonly T[], month: Date): (T & { state: DecisionState })[] {
  const current = lineOf(covers, month);
  const stateOf = (cover: T) => (cover === current ? 'CURRENT' : cover.month > current!.month ? 'COMING' : 'PAST');
  return [...covers].sort((a, b) => b.month.getTime() - a.month.getTime()).map((cover) => ({ ...cover, state: stateOf(cover) }));
}
