import { useHr } from '../api/hooks';
import { addDays, addMonths, daysInMonth, formatMonth, weekdayOf } from '../data/dates';
import type { DayCode, LeaveRequest } from '../data/types';
import { useMe } from '../me';
import { DateField } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { useParam } from '../ui/use-param';
import { Legend, MonthGrid } from './MonthGrid';
import { LeaveTabs } from './shared';

export function LeaveCalendarPage() {
  const { today } = useMe();
  const [month, setMonth] = useParam('month', today.slice(0, 7));
  const requests = useHr('requests');
  const holidays = useHr('holidays');
  const people = useHr('attendanceMonth', month);
  const approved = (requests.data ?? []).filter((request): request is LeaveRequest => request.kind === 'leave' && request.status === 'approved');
  const holidayDates = new Set(holidays.data?.map((holiday) => holiday.date));
  const codes = (employeeId: string) => Array.from({ length: daysInMonth(month) }, (_, index): DayCode => {
    const date = addDays(`${month}-01`, index);
    if (holidayDates.has(date)) return 'H';
    if (weekdayOf(date) === 0) return 'W';
    return approved.some((request) => request.employeeId === employeeId && request.from <= date && date <= request.to) ? 'V' : '.';
  });
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave and permission', to: '/hr/leave/requests' }, { label: 'Leave calendar' }]}
        title="Leave calendar"
        subtitle={`${formatMonth(month)}. Approved leave only.`}
      />
      <LeaveTabs />
      <div className="flex items-center gap-2">
        <Stepped what="month" onPrevious={() => setMonth(addMonths(month, -1))} onNext={() => setMonth(addMonths(month, 1))}>
          <DateField kind="month" label="Month" hideLabel value={month} onChange={setMonth} className="w-[220px]" />
        </Stepped>
      </div>
      <Loaded query={people}>
        {(data) => (
          <MonthGrid caption={`Approved leave in ${formatMonth(month)}`} month={month} today={today} rows={data.rows.map((row) => ({ ...row, days: codes(row.employeeId) }))} />
        )}
      </Loaded>
      <Legend codes={['V', 'H', 'W']} names={{ V: 'On leave' }} />
    </>
  );
}
