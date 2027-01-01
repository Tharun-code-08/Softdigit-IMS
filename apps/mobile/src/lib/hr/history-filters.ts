import { isRealDay } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import type { HrHistoryFilters, HrHistoryKind } from '@/lib/hr/history-types';

/** The filters of the change history, and who finds which. The server leaves out what a person may not see. The website's features/hr/history/HistoryPage. */
type KindChoice = { value: HrHistoryKind; label: string };
const KINDS: (KindChoice & { needs?: keyof HistoryReader })[] = [
  { value: 'employee', label: 'Staff details' },
  { value: 'login', label: 'App logins' },
  { value: 'pay', label: 'Pay', needs: 'seesPay' },
  { value: 'run', label: 'Payroll runs', needs: 'seesPay' },
  { value: 'rights', label: 'HR role and salaries', needs: 'seesRights' },
  { value: 'setup', label: 'Shops, shifts, roster, holidays, attendance and settings' },
  { value: 'leave', label: 'Leave', needs: 'seesLeave' },
];

/** `seesRights`: the company has an HR role, or whoever reads it is an Owner, who can have taken one away. Undefined: not known yet. */
export type HistoryReader = { seesPay: boolean; seesRights: boolean; seesLeave: boolean | undefined };

/** `asked`: the kind of a link counts until it is known whether the person has it. */
export const historyKinds = (reader: HistoryReader, asked?: string): KindChoice[] => KINDS.filter(({ value, needs }) => !needs || (reader[needs] ?? value === asked));

export type HistoryAddress = { kind?: string; from?: string; to?: string; person?: string };
/** What the address of the page asks for, without what it does not have. */
export function filtersIn({ kind, from, to, person }: HistoryAddress, kinds: readonly KindChoice[]): HrHistoryFilters {
  const day = (typed: string | undefined) => (typed && isRealDay(typed) ? typed : undefined);
  return { employeeId: person || undefined, kind: kinds.find(({ value }) => value === kind)?.value, from: day(from), to: day(to) };
}

function daysText({ from, to }: HrHistoryFilters): string {
  if (from && to) return from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`;
  return from ? `from ${formatDate(from)}` : to ? `until ${formatDate(to)}` : '';
}
/** "All changes", "Pay, from 1 Dec 2026". Whose changes they are is not in it. */
export function filtersText(filters: HrHistoryFilters, kinds: readonly KindChoice[]): string {
  const kind = kinds.find(({ value }) => value === filters.kind)?.label ?? 'All changes';
  return [kind, daysText(filters)].filter(Boolean).join(', ');
}
