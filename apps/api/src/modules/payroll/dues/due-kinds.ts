import type { HrDueKind } from '@prisma/client';
import type { HrChange } from '../../employees/hr-history';
import { payMonth, type PayMonth } from '../month-pay';
import { daysInclusive } from '../pay-lines';
import { monthsLater, monthStart, monthText } from '../pay-months';

/** What a due is and what it is for. No database here. `period`: the first day of what it is for, which `month` begins with. */
export type Due = { kind: HrDueKind; month: PayMonth; period: Date };

/**
 * `id`: how its address begins. `field`: what the change history calls the period. `months`: the salary months that can hold something
 * of it, counted from the period. `begins`: with which months of a year a period begins, when not with every one.
 */
const KINDS: Record<HrDueKind, { id: string; field: string; months: readonly number[]; begins?: readonly number[] }> = {
  PF: { id: 'PF', field: 'dueMonth', months: [0] },
  ESI: { id: 'ESI', field: 'dueMonth', months: [0] },
  // For a half-year.
  PROFESSIONAL_TAX: { id: 'PROFESSIONAL', field: 'dueHalfYear', months: [0, 1, 2, 3, 4, 5], begins: [4, 10] },
  // For a calendar year. The month is the one whose pay it is taken from.
  WELFARE_FUND: { id: 'WELFARE', field: 'dueYear', months: [0] },
  // For what was paid in a month. It is usually by the run of that month or of the one before; pay that is recorded much later counts there too.
  INCOME_TAX: { id: 'INCOME', field: 'duePaidIn', months: [-1, 0] },
};
export const DUE_KINDS = Object.keys(KINDS) as HrDueKind[];

/** `day`: any day of the month that the period begins with. */
export function dueOf(kind: HrDueKind, day: Date): Due {
  const month = payMonth(day.getUTCFullYear(), day.getUTCMonth() + 1);
  return { kind, month, period: month.start };
}

/** 'PF-2027-01', and back. Null for anything else. */
export const dueId = ({ kind, period }: Pick<Due, 'kind' | 'period'>): string => `${KINDS[kind].id}-${monthText(period)}`;
export function dueOfId(id: string): Due | null {
  const [, name, month] = /^([A-Z]+)-(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(id) ?? [];
  const kind = DUE_KINDS.find((one) => KINDS[one].id === name);
  const { begins } = kind ? KINDS[kind] : {};
  return kind && (!begins || begins.includes(Number(month.slice(5)))) ? dueOf(kind, monthStart(month)) : null;
}

/** The salary months that can hold something of a due. Of income tax the months of the runs, as long as they were paid in time. */
export const salaryMonthsOf = ({ kind, period }: Pick<Due, 'kind' | 'period'>): Date[] => KINDS[kind].months.map((count) => monthsLater(period, count));

/** From the first to the last day on which somebody can work for what a due is about. The welfare fund is for a whole year. */
export function spanOf(due: Pick<Due, 'kind' | 'period'>): PayMonth {
  const year = due.period.getUTCFullYear();
  const months = due.kind === 'WELFARE_FUND' ? [payMonth(year, 1).start, payMonth(year, 12).start] : salaryMonthsOf(due);
  const [first, last] = [months[0], months[months.length - 1]];
  const { end } = payMonth(last.getUTCFullYear(), last.getUTCMonth() + 1);
  return { start: first, end, days: daysInclusive(first, end) };
}

/** How a line of the change history names a due, and back. Null for a line about something else. */
export const named = ({ kind, period }: Due): HrChange[] => [{ field: 'due', to: kind }, { field: KINDS[kind].field, to: monthText(period) }];
export function dueInHistory(changes: readonly HrChange[]): Due | null {
  const kind = DUE_KINDS.find((one) => changes.some(({ field, to }) => field === 'due' && to === one));
  const month = kind && changes.find(({ field }) => field === KINDS[kind].field)?.to;
  return kind && month ? dueOf(kind, monthStart(month)) : null;
}
