import { useNavigate } from 'react-router-dom';
import { useJoinersLeavers, type JoinerLeaverLine, type JoinersLeaversAbout } from '@/hooks/use-joiners-leavers';
import type { ReportAsked } from '@/hooks/use-attendance-reports';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { formatDay } from '../data/dates';
import { EMPLOYMENT_TYPES } from '../employees/employee-status';
import { labelOf, LEAVING_KINDS } from '../job/job-text';
import { people } from '../payroll/payroll-format';
import { EmptyState, Note } from '../ui/basics';
import { Loaded } from '../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { aboutPerson, isSearched } from './report-text';
import { NobodyFound } from './ReportNotes';

const none = <span className="text-hr-muted">None</span>;
const stepText = ({ step }: JoinerLeaverLine) => (step === 'JOINED' ? 'Joined' : 'Left');
const employmentText = ({ employmentType }: JoinerLeaverLine) => labelOf(EMPLOYMENT_TYPES, employmentType);

const COLUMNS: Column<JoinerLeaverLine>[] = [
  { key: 'name', header: 'Employee', cell: (line) => <PersonCell name={line.name} sub={aboutPerson(line)} to={`/hr/employees/${line.employeeId}?tab=job`} />, sortBy: (line) => line.name },
  {
    key: 'step', header: 'Joined or left', width: 120, sortBy: stepText,
    cell: (line) => <>{stepText(line)}{line.leaving && <span className="hr-caption block text-hr-muted">{labelOf(LEAVING_KINDS, line.leaving)}</span>}</>,
  },
  { key: 'day', header: 'Day', width: 122, cell: (line) => formatDay(line.day), sortBy: (line) => line.day },
  { key: 'department', header: 'Department', width: 140, cell: (line) => line.department?.name ?? none, sortBy: (line) => line.department?.name ?? '' },
  { key: 'designation', header: 'Designation', width: 150, cell: (line) => line.designation || none, sortBy: (line) => line.designation ?? '' },
  { key: 'employment', header: 'Employment type', width: 110, cell: employmentText, sortBy: employmentText },
];

function Notes({ about: { noJoiningDay, noLastDay } }: { about: JoinersLeaversAbout }) {
  return (
    <div className="flex flex-col gap-2">
      <Note icon="info">The shop, the department and the rest are those of the day somebody joined or left. A last day that is still to come is in this report from that day on.</Note>
      {noJoiningDay > 0 && <Note icon="people">{`${people(noJoiningDay)} in the company ${noJoiningDay === 1 ? 'has' : 'have'} no joining day, so this report cannot show when they joined.`}</Note>}
      {noLastDay > 0 && <Note icon="people">{`${people(noLastDay)} left without a last day, so this report cannot show when they left.`}</Note>}
    </div>
  );
}

/** Who joined and who left, the oldest day first. */
export function JoinersLeaversReport({ asked, search, onClearSearch }: { asked: ReportAsked; search: string; onClearSearch: () => void }) {
  const navigate = useNavigate();
  const report = useJoinersLeavers(asked);
  const shown = (report.data?.lines ?? []).filter((line) => isSearched(line, search));
  const { rows, sorting, ...pager } = usePages(shown, COLUMNS, `${asked.from} ${asked.to} ${asked.shopId} ${search}`, 25);
  return (
    <>
      <NotUpToDate query={report} />
      <Loaded query={report}>
        {({ lines, about }) => (
          <>
            {lines.length === 0 ? <EmptyState icon="people" title="Nobody joined or left" body="Choose another period or another shop." /> : shown.length === 0 ? <NobodyFound search={search} onClear={onClearSearch} /> : (
              <DataTable caption="Who joined and who left in this period" columns={COLUMNS} rows={rows} rowKey={(line) => `${line.employeeId}:${line.step}`} sorting={sorting} onOpen={(line) => navigate(`/hr/employees/${line.employeeId}?tab=job`)}><Pagination pager={pager} /></DataTable>
            )}
            <Notes about={about} />
          </>
        )}
      </Loaded>
    </>
  );
}
