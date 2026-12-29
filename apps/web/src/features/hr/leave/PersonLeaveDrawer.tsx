import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { usePersonLeave, type LeaveBalance, type LeaveLine, type LeaveType, type PersonLeave } from '@/hooks/use-leave';
import { activeSupportSessionId } from '@/lib/support-session';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { stampText } from '../attendance/clock';
import { formatDate } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Banner, Button, Note, TextLink } from '../ui/basics';
import { Drawer } from '../ui/dialogs';
import { SelectField } from '../ui/fields';
import { Loaded } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { beforeStartText, daysText, lineText, signed, yearText } from './leave-text';
import { LeaveDaysDialog, OpeningDialog } from './LeaveDaysDialogs';
import { useLeaveStart } from './LeaveSwitch';

type Props = { employeeId: string; types: LeaveType[]; /** Undefined: that of today. */ year: number | undefined; onYear: (year: number) => void; onClose: () => void };

/** What one person has left, with every line of a leave year behind it. */
export function PersonLeaveDrawer({ employeeId, types, year, onYear, onClose }: Props) {
  const { from } = useLeaveStart();
  const query = usePersonLeave(employeeId, year);
  const [asking, setAsking] = useState<'DAYS' | 'OPENING' | null>(null);
  const person = query.data;
  const close = () => setAsking(null);
  // Days can be added to a type that is in use and counted. Before the first day of leave there is only the opening balance.
  const possible = types.filter(({ id, archived }) => !archived && person?.balances.some(({ typeId, left }) => typeId === id && left !== null));
  const mayAdd = person?.canChange && companyToday() >= from && possible.length > 0;
  const mayOpen = person?.canChange && !!person.opening?.days.length;
  return (
    <Drawer
      wide
      title={person?.name ?? 'One person'}
      subtitle={person && [person.employeeCode, person.designation, person.shop?.name].filter(Boolean).join(', ')}
      onClose={onClose}
      footer={(
        <>
          <Button look="secondary" onClick={onClose}>Close</Button>
          {mayOpen && <Button look="secondary" onClick={() => setAsking('OPENING')}>Opening balance</Button>}
          {mayAdd && <Button icon="edit" onClick={() => setAsking('DAYS')}>Add or take days</Button>}
        </>
      )}
    >
      <Loaded query={query}>
        {(data) => (
          <>
            <NotUpToDate query={query} />
            <Panel person={data} types={types} onYear={onYear} />
            {asking === 'DAYS' && <LeaveDaysDialog person={data} types={possible} onSaved={({ year: of }) => { close(); onYear(of.year); }} onClose={close} />}
            {asking === 'OPENING' && <OpeningDialog person={data} types={types} read={query.refetch} onClose={close} />}
          </>
        )}
      </Loaded>
    </Drawer>
  );
}

function Panel({ person, types, onYear }: Pick<Props, 'types' | 'onYear'> & { person: PersonLeave }) {
  const navigate = useNavigate();
  const { from, yearStart } = useLeaveStart();
  const counted = person.balances.filter(({ left }) => left !== null);
  const wrongOf = (typeId: string) => person.misplaced.filter((one) => one.typeId === typeId);
  // A type that is not for the person any more has no balance here, but its days can still be wrong. Then its name stands above.
  const others = person.misplaced.filter(({ typeId }) => !counted.some((balance) => balance.typeId === typeId));
  return (
    <>
      {companyToday() < from && <Banner tone="info" title={beforeStartText(from)} />}
      {person.noJoiningDay && <Banner tone="warning" title="The joining day is missing" message="The waiting time counts as over." />}
      {counted.length === 0 ? <p className="hr-sub text-hr-muted">This person has no days of leave here.</p> : (
        <ul aria-label="What is left" className="rounded-hr-control border border-hr-line">
          {counted.map((balance) => (
            <li key={balance.typeId} className="flex flex-col gap-3 border-t border-hr-pressed px-4 py-3 first:border-t-0">
              <BalanceOf balance={balance} late={balance.kind === 'DAY_OFF_OWED' ? person.lateDays : 0} />
              {wrongOf(balance.typeId).map(({ text }) => <Banner key={text} tone="warning" title="To put right by hand" message={text} />)}
            </li>
          ))}
        </ul>
      )}
      {others.map(({ typeId, text }) => <Banner key={`${typeId} ${text}`} tone="warning" title={`${types.find(({ id }) => id === typeId)?.name ?? 'Leave'}: to put right by hand`} message={text} />)}
      {!person.canChange && <Note icon="lock">{activeSupportSessionId() ? 'You can look at these days, but not change them.' : 'This is your own record. Only the Owner can change your balance.'}</Note>}
      <SelectField label="Leave year" value={String(person.year.year)} onChange={(year) => onYear(Number(year))} options={person.years.map((year) => ({ value: String(year), label: yearText(year, yearStart) }))} />
      {person.lines.length
        ? <DataTable caption="Lines of the leave year" columns={LINES} rows={person.lines} rowKey={(line) => line.id ?? `${line.kind} ${line.type.id} ${line.day}`}
            canOpen={(line) => Boolean(line.requestId)} onOpen={(line) => navigate(`/hr/leave/requests?open=${line.requestId}`)} />
        : <p className="hr-sub text-hr-muted">Nothing in this leave year.</p>}
      <TextLink to={`/hr/employees/${person.employeeId}?tab=history`} className="self-start">Change history</TextLink>
    </>
  );
}

export function BalanceOf({ balance: { name, left, fromLastYear, creditedThisYear, comingLeave }, late }: { balance: LeaveBalance; late: number }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="hr-body-medium break-words">{name}</p>
        <p className="hr-foot text-hr-muted">{fromLastYear !== null && `${fromLastYear} from last year, `}{creditedThisYear} added this year</p>
        {!!comingLeave && <p className="hr-foot text-hr-muted">{daysText(comingLeave)} of coming leave {comingLeave === 1 ? 'is' : 'are'} taken off already</p>}
        {late > 0 && <p className="hr-foot text-hr-warning">{daysText(late)} should have been given by now</p>}
      </div>
      <p className="hr-body-medium shrink-0">{daysText(left!)} left</p>
    </div>
  );
}

/** What a line is, and who entered it. A line without an id is counted, but the server has not written it down yet. */
function About({ line }: { line: LeaveLine }) {
  return (
    <>
      <span className="block">{line.requestId ? <TextLink to={`/hr/leave/requests?open=${line.requestId}`}>{lineText(line)}</TextLink> : lineText(line)}</span>
      {line.kind === 'CARRIED_OVER' && !line.id && <span className="hr-foot block text-hr-muted">Not confirmed yet</span>}
      {line.reason && <span className="hr-foot block wrap-anywhere">{line.reason}</span>}
      {line.giveBy && <span className="hr-foot block text-hr-muted">To be given by {formatDate(line.giveBy)}</span>}
      {line.by && line.at && <span className="hr-foot block text-hr-muted">{line.by}, {stampText(line.at)}</span>}
    </>
  );
}

const LINES: Column<LeaveLine>[] = [
  { key: 'day', header: 'Day', width: 90, cell: ({ day }) => formatDate(day) },
  { key: 'type', header: 'Type', width: 80, cell: ({ type }) => type.shortName },
  { key: 'what', header: 'What', cell: (line) => <About line={line} /> },
  { key: 'days', header: 'Days', width: 50, right: true, cell: ({ days }) => signed(days) },
  { key: 'after', header: 'Left', width: 50, right: true, cell: ({ after }) => after },
];
