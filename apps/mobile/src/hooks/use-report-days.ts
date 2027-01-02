import { useListAddress } from '@/hooks/use-list-address';
import { companyToday, isRealDay } from '@/lib/kit/clock';
import { DAYS_KINDS, shownDays, type AskedDays, type DaysKind, type ShownDays } from '@/lib/report-days';

export type ReportDays = { days: ShownDays; choose: (next: AskedDays) => void };

/** The days of a report, which stand in its address: so a link can name them, and "Last 30 days" are those of the day on which it is opened. `start`: without any. */
export function useReportDays(start: DaysKind): ReportDays {
  const { asked, change } = useListAddress({ days: DAYS_KINDS, from: isRealDay, to: isRealDay }, ['days', 'from', 'to']);
  return { days: shownDays(asked, start, companyToday()), choose: ({ days, from, to }) => change({ days, from, to }) };
}
