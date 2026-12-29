import { useNavigate } from 'react-router-dom';
import { useAttendanceReport, type PersonLine, type Report, type ReportAsked } from '@/hooks/use-attendance-reports';
import { lengthText } from '../attendance/day-text';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { formatLength } from '../data/dates';
import { TextLink } from '../ui/basics';
import { Loaded } from '../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { aboutPerson, days, isSearched } from './report-text';
import { NobodyFound, nobodyIn, ReportNotes } from './ReportNotes';

type Count = 'present' | 'absent' | 'leave' | 'unpaidLeave' | 'off' | 'holiday' | 'open' | 'closed' | 'waiting';
type DaysOf = (report: Report, employeeCode: string) => string;

const count = (key: Count, header: string, width: number): Column<PersonLine> => ({ key, header, width, right: true, cell: (line) => line[key], sortBy: (line) => line[key] });

/** Leave stands there only when somebody has some. */
function columnsFor(lines: PersonLine[], daysOf: DaysOf): Column<PersonLine>[] {
  const some = (key: Count, header: string, width: number) => (lines.some((line) => line[key] > 0) ? [count(key, header, width)] : []);
  return [
    { key: 'name', header: 'Employee', cell: (line) => <PersonCell name={line.name} sub={aboutPerson(line)} to={`/hr/employees/${line.employeeId}`} />, sortBy: (line) => line.name },
    count('present', 'Present', 64),
    {
      key: 'absent', header: 'Absent', width: 64, right: true, sortBy: (line) => line.absent,
      cell: (line) => (line.absent > 0 ? <TextLink to={daysOf('absent', line.employeeCode)} aria-label={`${line.name}: ${days(line.absent)} absent`}>{line.absent}</TextLink> : 0),
    },
    ...some('leave', 'On leave', 64), ...some('unpaidLeave', 'Unpaid leave', 64),
    count('off', 'Days off', 64), count('holiday', 'Holidays', 68), count('open', 'No result yet', 72),
    {
      key: 'late', header: 'Late', width: 84, right: true, sortBy: (line) => line.late,
      cell: (line) => (line.late > 0 ? (
        <>
          <TextLink to={daysOf('late', line.employeeCode)} aria-label={`${line.name}: late on ${days(line.late)}`}>{line.late}</TextLink>
          <span className="hr-caption block text-hr-muted">{lengthText(line.lateMinutes)}</span>
        </>
      ) : 0),
    },
    { key: 'worked', header: 'Worked', width: 88, right: true, cell: (line) => formatLength(line.workedMinutes), sortBy: (line) => line.workedMinutes },
    count('closed', 'Closed automatically', 94), count('waiting', 'Waiting for HR', 72),
  ];
}

export function PeopleReport({ asked, search, onClearSearch, daysOf }: { asked: ReportAsked; search: string; onClearSearch: () => void; daysOf: DaysOf }) {
  const navigate = useNavigate();
  const report = useAttendanceReport(asked);
  const shown = (report.data?.lines ?? []).filter((line) => isSearched(line, search));
  const columns = columnsFor(shown, daysOf);
  const { rows, sorting, ...pager } = usePages(shown, columns, `${asked.from} ${asked.to} ${asked.shopId} ${search}`, 25);
  return (
    <>
      <NotUpToDate query={report} />
      <Loaded query={report}>
        {({ about }) => nobodyIn(about) ?? (
          <>
            {shown.length === 0 ? <NobodyFound search={search} onClear={onClearSearch} /> : (
              <DataTable caption="Attendance of everybody in this period" columns={columns} rows={rows} rowKey={(line) => line.employeeId} sorting={sorting} onOpen={(line) => navigate(`/hr/employees/${line.employeeId}`)}><Pagination pager={pager} /></DataTable>
            )}
            <ReportNotes about={about}>The numbers are days, and half a day is 0.5. A day without a check-in counts as absent only from the end of the next day. Until then it has no result yet.</ReportNotes>
          </>
        )}
      </Loaded>
    </>
  );
}
