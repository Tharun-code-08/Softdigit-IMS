import { useDaysReport, type DayLine, type Report, type ReportAsked } from '@/hooks/use-attendance-reports';
import { dayIn, timeOn } from '../attendance/clock';
import { lengthText } from '../attendance/day-text';
import { ResultBadges } from '../attendance/DayBadges';
import { DayDrawer } from '../attendance/DayDrawer';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { formatDay } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Badge, EmptyState } from '../ui/basics';
import type { StatusName } from '../ui/status';
import { Loaded } from '../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { aboutPerson, isSearched } from './report-text';
import { NobodyFound, nobodyIn, ReportNotes } from './ReportNotes';

type DaysOnly = Exclude<Report, 'attendance'>;

const keyOf = ({ employeeId, day }: DayLine) => `${employeeId}:${day.date}`;
const halvesAbsent = ({ day }: DayLine) => [day.first, day.second].filter((half) => half === 'ABSENT').length / 2;
const none = <span className="text-hr-muted">None</span>;

const TEXT: Record<DaysOnly, { caption: string; note: string; good: { title: string; body: string } }> = {
  late: {
    caption: 'Days on which somebody came late',
    note: 'Late counts from the start of the shift, once the minutes of grace are over. Somebody who comes late is still present.',
    good: { title: 'Nobody came late', body: 'Everybody was on time in this period.' },
  },
  absent: {
    caption: 'Days on which somebody was absent',
    note: 'A day without a check-in is in this list only from the end of the next day. Unpaid leave is not absence: the attendance report has it.',
    good: { title: 'Nobody was absent', body: 'No day in this period counts as absent. Yesterday and today can still change.' },
  },
};

function Marks({ line: { day } }: { line: DayLine }) {
  const marks: StatusName[] = [...(day.waiting ? ['for-hr' as const] : []), ...(day.closedAt ? ['closed' as const] : []), ...(day.corrected ? ['corrected' as const] : [])];
  return marks.length ? <span className="flex flex-wrap gap-1">{marks.map((status) => <Badge key={status} status={status} />)}</span> : none;
}

function columnsFor(report: DaysOnly, onOpen: (line: DayLine) => void): Column<DayLine>[] {
  const time = (key: 'checkIn' | 'checkOut', header: string, width: number): Column<DayLine> => {
    const instant = ({ day }: DayLine) => (key === 'checkOut' ? day.closedAt ?? day.checkOut : day.checkIn);
    return { key, header, width, cell: (line) => { const at = instant(line); return at ? timeOn(line.day.date, at) : none; }, sortBy: (line) => instant(line) ?? '' };
  };
  return [
    { key: 'name', header: 'Employee', cell: (line) => <PersonCell name={line.name} sub={aboutPerson(line)} onOpen={() => onOpen(line)} />, sortBy: (line) => line.name },
    { key: 'date', header: 'Day', width: 122, cell: ({ day }) => formatDay(day.date), sortBy: ({ day }) => day.date },
    {
      key: 'shift', header: 'Shift', width: 110, sortBy: ({ day }) => day.shift?.name ?? '',
      cell: ({ day: { shift } }) => (shift ? <>{shift.name}<span className="hr-caption block text-hr-muted">{shift.starts} to {shift.ends}</span></> : none),
    },
    report === 'late'
      ? { key: 'late', header: 'Late', width: 84, cell: ({ day }) => lengthText(day.lateMinutes), sortBy: ({ day }) => day.lateMinutes }
      : { key: 'absent', header: 'Days absent', width: 70, cell: halvesAbsent, sortBy: halvesAbsent },
    time('checkIn', 'In', 56), time('checkOut', 'Out', 76),
    // In the late report the minutes have a column of their own.
    { key: 'result', header: 'Result', width: 140, cell: ({ day }) => <ResultBadges day={report === 'late' ? { ...day, lateMinutes: 0 } : day} /> },
    { key: 'marks', header: 'Marks', width: 160, cell: (line) => <Marks line={line} /> },
  ];
}

/** The late or the absent days, each with the panel of the day behind it. */
export function DaysReport({ report: which, asked, search, onClearSearch }: { report: DaysOnly; asked: ReportAsked; search: string; onClearSearch: () => void }) {
  const report = useDaysReport(which, asked);
  /** A person and a day. */
  const [open, setOpen] = useParam('open');
  const [openPerson, openDate] = open.split(':');
  const text = TEXT[which];
  const show = (line: DayLine) => setOpen(keyOf(line));
  const columns = columnsFor(which, show);
  const shown = (report.data?.lines ?? []).filter((line) => isSearched(line, search));
  const { rows, sorting, ...pager } = usePages(shown, columns, `${asked.from} ${asked.to} ${asked.shopId} ${search}`, 25);
  return (
    <>
      <NotUpToDate query={report} />
      <Loaded query={report}>
        {({ lines, about }) => nobodyIn(about) ?? (
          <>
            {lines.length === 0 ? <EmptyState icon="check-circle" {...text.good} /> : shown.length === 0 ? <NobodyFound search={search} onClear={onClearSearch} /> : (
              <DataTable caption={text.caption} columns={columns} rows={rows} rowKey={keyOf} sorting={sorting} onOpen={show}><Pagination pager={pager} /></DataTable>
            )}
            <ReportNotes about={about}>{text.note}</ReportNotes>
          </>
        )}
      </Loaded>
      {openPerson && openDate && <DayDrawer key={open} employeeId={openPerson} date={dayIn(openDate, companyToday())} onClose={() => setOpen(null)} />}
    </>
  );
}
