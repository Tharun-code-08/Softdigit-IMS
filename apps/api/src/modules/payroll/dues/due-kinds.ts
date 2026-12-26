import type { HrDueKind } from '@prisma/client';
import type { HrChange } from '../../employees/hr-history';
import { payMonth, type PayMonth } from '../month-pay';
import { monthsLater, monthStart, monthText } from '../pay-months';

/** What a due is and what it is for. No database here. `period`: the first day of what it is for, which `month` begins with. */
export type Due = { kind: DueKind; month: PayMonth; period: Date };
export type DueKind = keyof typeof KINDS;

/**
 * `id`: how its address begins. `field`: what the change history calls the period. `months`: the salary months that can hold something
 * of it, counted from the period.
 */
const KINDS = {
  PF: { id: 'PF', field: 'dueMonth', months: [0] },
  ESI: { id: 'ESI', field: 'dueMonth', months: [0] },
} as const satisfies Partial<Record<HrDueKind, { id: string; field: string; months: readonly number[] }>>;
export const DUE_KINDS = Object.keys(KINDS) as DueKind[];

/** `day`: any day of the month that the period begins with. */
export function dueOf(kind: DueKind, day: Date): Due {
  const month = payMonth(day.getUTCFullYear(), day.getUTCMonth() + 1);
  return { kind, month, period: month.start };
}

/** 'PF-2027-01', and back. Null for anything else. */
export const dueId = ({ kind, period }: Pick<Due, 'kind' | 'period'>): string => `${KINDS[kind].id}-${monthText(period)}`;
export function dueOfId(id: string): Due | null {
  const [, name, month] = /^([A-Z]+)-(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(id) ?? [];
  const kind = DUE_KINDS.find((one) => KINDS[one].id === name);
  return kind ? dueOf(kind, monthStart(month)) : null;
}

/** The salary months that can hold something of a due. */
export const salaryMonthsOf = ({ kind, period }: Pick<Due, 'kind' | 'period'>): Date[] => KINDS[kind].months.map((count) => monthsLater(period, count));

/** How a line of the change history names a due, and back. Null for a line about something else. */
export const named = ({ kind, period }: Due): HrChange[] => [{ field: 'due', to: kind }, { field: KINDS[kind].field, to: monthText(period) }];
export function dueInHistory(changes: readonly HrChange[]): Due | null {
  const kind = DUE_KINDS.find((one) => changes.some(({ field, to }) => field === 'due' && to === one));
  const month = kind && changes.find(({ field }) => field === KINDS[kind].field)?.to;
  return kind && month ? dueOf(kind, monthStart(month)) : null;
}
