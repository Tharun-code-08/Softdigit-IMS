import type { CalendarPerson, LeaveOfDay } from '@/hooks/use-leave-requests';
import { cn } from '@/lib/cn';
import { addDays, daysInMonth, formatDay, formatMonth } from '../data/dates';
import { HrIcon } from '../ui/icons';
import { STATUS } from '../ui/status';
import { PersonCell } from '../ui/table';
import { leaveName, withHalf } from './leave-text';

const NAME_WIDTH = 208;
const DAY_WIDTH = 26;
const HALF_SIGN = '½';

type MonthGridProps = { month: string; today: string; people: CalendarPerson[]; onOpen: (requestId: string) => void };

/** One row a person, one narrow column a day. Each mark has its words for screen readers and on hover. On a narrow window it scrolls sideways while the names stay. */
export function MonthGrid({ month, today, people, onOpen }: MonthGridProps) {
  const dates = Array.from({ length: daysInMonth(month) }, (_, index) => addDays(`${month}-01`, index));
  return (
    <div role="region" aria-label={`Leave in ${formatMonth(month)}`} tabIndex={0} className="overflow-x-auto" style={{ scrollPaddingLeft: NAME_WIDTH }}>
      <table data-mobile="scroll" style={{ minWidth: NAME_WIDTH + dates.length * DAY_WIDTH }} className="w-full table-fixed border-collapse">
        <caption className="sr-only">Leave in {formatMonth(month)}</caption>
        <colgroup><col style={{ width: NAME_WIDTH }} />{dates.map((date) => <col key={date} />)}</colgroup>
        <thead>
          <tr className="hr-caption bg-hr-subtle text-hr-muted [&>th]:font-normal">
            <th scope="col" className="sticky left-0 z-10 bg-hr-subtle py-2 pl-4 text-left">Name</th>
            {dates.map((date) => <th key={date} scope="col" aria-current={date === today ? 'date' : undefined} className={cn('py-2 text-center', date === today && 'text-hr-ink')}>{Number(date.slice(8))}</th>)}
          </tr>
        </thead>
        <tbody>
          {people.map((person) => (
            <tr key={person.employeeId} className="border-t border-hr-pressed">
              <th scope="row" abbr={person.name} className="sticky left-0 z-10 break-words bg-hr-surface py-1.5 pl-4 text-left">
                <PersonCell name={person.name} sub={person.employeeCode} to={`/hr/employees/${person.employeeId}?tab=leave`} />
              </th>
              {dates.map((date) => <td key={date} className="p-0 text-center"><Cell person={person} date={date} onOpen={onOpen} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One leave for the whole day, or the two halves of it. */
function leaveTexts(halves: LeaveOfDay[]) {
  const [first, second] = halves;
  if (second && first.requestId === second.requestId && first.paid === second.paid) return [{ ...first, isHalf: false, text: leaveName(first) }];
  return halves.map((one) => ({ ...one, isHalf: true, text: withHalf(leaveName(one), one.half) }));
}

function Cell({ person: { name, off, holidays, notHere, leave }, date, onOpen }: { person: CalendarPerson; date: string; onOpen: (requestId: string) => void }) {
  const halves = leave.filter((one) => one.date === date);
  if (halves.length > 0) {
    return leaveTexts(halves).map(({ requestId, half, paid, isHalf, text }) => (
      <button
        key={half}
        type="button"
        title={`${formatDay(date)}: ${text}`}
        aria-label={`${name}, ${formatDay(date)}: ${text}`}
        onClick={() => onOpen(requestId)}
        className={cn('inline-flex size-6 items-center justify-center rounded-md hover:bg-hr-subtle', paid ? 'text-hr-info' : 'text-hr-danger')}
      >
        {isHalf ? <span aria-hidden="true" className={cn('hr-sub-strong', !paid && 'line-through')}>{HALF_SIGN}</span> : <HrIcon name={STATUS[paid ? 'leave' : 'unpaid-leave'].icon} size={14} />}
      </button>
    ));
  }
  const holiday = holidays.find((one) => one.date === date);
  const mark = holiday ? 'holiday' as const : off.includes(date) ? 'day-off' as const : null;
  if (!mark) return notHere.includes(date) ? <span title={`${formatDay(date)}: does not work here`} className="text-hr-muted"><span aria-hidden="true">–</span><span className="sr-only">Does not work here</span></span> : null;
  const text = holiday?.name ?? STATUS[mark].label;
  return <span title={`${formatDay(date)}: ${text}`} className={cn('inline-flex size-6 items-center justify-center', holiday ? 'text-hr-accent' : 'text-hr-muted')}><HrIcon name={STATUS[mark].icon} size={14} aria-label={text} /></span>;
}

/** What the marks mean. */
export function MonthMarks() {
  return (
    <ul aria-label="Marks" className="hr-foot flex flex-wrap gap-4 text-hr-muted">
      <li className="flex items-center gap-1.5"><HrIcon name={STATUS.leave.icon} size={14} className="text-hr-info" />On leave</li>
      <li className="flex items-center gap-1.5"><span aria-hidden="true" className="hr-sub-strong text-hr-info">{HALF_SIGN}</span>Half a day of leave</li>
      <li className="flex items-center gap-1.5"><HrIcon name={STATUS['unpaid-leave'].icon} size={14} className="text-hr-danger" />Crossed out: unpaid</li>
      <li className="flex items-center gap-1.5"><HrIcon name={STATUS.holiday.icon} size={14} className="text-hr-accent" />Holiday</li>
      <li className="flex items-center gap-1.5"><HrIcon name={STATUS['day-off'].icon} size={14} />Day off</li>
    </ul>
  );
}
