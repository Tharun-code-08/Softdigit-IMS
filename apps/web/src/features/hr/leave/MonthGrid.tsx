import type { ReactNode } from 'react';
import type { CalendarRow } from '@/hooks/use-leave-requests';
import { cn } from '@/lib/cn';
import { leaveName } from '../attendance/day-text';
import { addDays, daysInMonth, formatDay, formatMonth } from '../data/dates';
import { Card } from '../ui/basics';
import { HrIcon, type HrIconName } from '../ui/icons';
import { PersonCell } from '../ui/table';
import { withPart } from './leave-text';

const MARKS = {
  leave: { label: 'Leave', icon: 'sun', ink: 'text-hr-info' },
  unpaid: { label: 'Unpaid leave', icon: 'sun-off', ink: 'text-hr-danger' },
  holiday: { label: 'Holiday', icon: 'star', ink: 'text-hr-accent' },
  off: { label: 'Day off', icon: 'minus', ink: 'text-hr-muted' },
  waiting: { label: 'Waits for an answer', icon: 'clock', ink: 'text-hr-warning' },
} satisfies Record<string, { label: string; icon: HrIconName; ink: string }>;

const NAME_WIDTH = 208;
const DAY_WIDTH = 26;

/** One row a person, one narrow column a day. On a narrow window it scrolls sideways while the names stay. */
export function MonthGrid({ month, today, rows, onOpen }: { month: string; today: string; rows: CalendarRow[]; onOpen: (requestId: string) => void }) {
  const days = Array.from({ length: daysInMonth(month) }, (_, index) => addDays(`${month}-01`, index));
  const caption = `Leave in ${formatMonth(month)}`;
  return (
    <Card>
      <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto" style={{ scrollPaddingLeft: NAME_WIDTH }}>
        <table data-mobile="scroll" style={{ minWidth: NAME_WIDTH + days.length * DAY_WIDTH }} className="w-full table-fixed border-collapse">
          <caption className="sr-only">{caption}</caption>
          <colgroup><col style={{ width: NAME_WIDTH }} />{days.map((day) => <col key={day} />)}</colgroup>
          <thead>
            <tr className="hr-caption bg-hr-subtle text-hr-muted [&>th]:font-normal">
              <th scope="col" className="sticky left-0 z-10 bg-hr-subtle py-2 pl-4 text-left">Name</th>
              {days.map((day, index) => <th key={day} scope="col" className={cn('py-2 text-center', day === today && 'text-hr-ink')}>{index + 1}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.employeeId} className="border-t border-hr-pressed">
                <th scope="row" abbr={row.name} className="sticky left-0 z-10 break-words bg-hr-surface py-1.5 pl-4 text-left"><PersonCell name={row.name} sub={row.employeeCode} to={`/hr/employees/${row.employeeId}`} /></th>
                {days.map((day) => <td key={day} className="p-0 text-center"><Cell row={row} day={day} onOpen={onOpen} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Cell({ row, day, onOpen }: { row: CalendarRow; day: string; onOpen: (requestId: string) => void }) {
  const halves = row.leave.filter(({ date }) => date === day);
  if (halves.length > 0) {
    // Each half can belong to another leave.
    return [...new Set(halves.map(({ requestId }) => requestId))].map((requestId) => {
      const mine = halves.filter((half) => half.requestId === requestId);
      const isWhole = mine.length > 1;
      const { icon, ink } = MARKS[mine.every(({ paid }) => paid) ? 'leave' : 'unpaid'];
      const text = `${formatDay(day)}: ${isWhole && mine[0].paid === mine[1].paid ? leaveName(mine[0]) : mine.map((half) => withPart(leaveName(half), half.half)).join('. ')}`;
      return (
        <button key={requestId} type="button" title={text} aria-label={`${row.name}, ${text}`} onClick={() => onOpen(requestId)} className={cn('inline-flex size-6 items-center justify-center rounded-md hover:bg-hr-subtle', ink)}>
          <HrIcon name={icon} size={isWhole ? 14 : 12} />{!isWhole && <span aria-hidden="true" className="hr-caption">½</span>}
        </button>
      );
    });
  }
  if (row.notHere.includes(day)) return <Sign text={`${formatDay(day)}: Does not work here`}><span aria-hidden="true">–</span></Sign>;
  const holiday = row.holidays.find(({ date }) => date === day);
  if (holiday) return <Sign text={`${formatDay(day)}: ${holiday.name}`}><HrIcon name={MARKS.holiday.icon} size={14} className={MARKS.holiday.ink} /></Sign>;
  if (row.off.includes(day)) return <Sign text={`${formatDay(day)}: ${MARKS.off.label}`}><HrIcon name={MARKS.off.icon} size={14} /></Sign>;
  return row.waiting.filter(({ from, to }) => from <= day && day <= to).map(({ requestId, type, part }) => {
    const text = `${formatDay(day)}: ${withPart(type.name, part)}. ${MARKS.waiting.label}`;
    return (
      <button key={requestId} type="button" title={text} aria-label={`${row.name}, ${text}`} onClick={() => onOpen(requestId)} className={cn('inline-flex size-6 items-center justify-center rounded-md hover:bg-hr-subtle', MARKS.waiting.ink)}>
        <HrIcon name={MARKS.waiting.icon} size={14} />
      </button>
    );
  });
}

/** A day that nobody can open. */
const Sign = ({ text, children }: { text: string; children: ReactNode }) => <span title={text} className="inline-flex size-6 items-center justify-center text-hr-muted">{children}<span className="sr-only">{text}</span></span>;

export function Legend() {
  return (
    <ul aria-label="Marks" className="hr-foot flex flex-wrap gap-4 text-hr-muted">
      {Object.values(MARKS).map(({ label, icon, ink }) => <li key={label} className="flex items-center gap-1.5"><HrIcon name={icon} size={14} className={ink} />{label}</li>)}
      <li className="flex items-center gap-1.5"><span aria-hidden="true">½</span>Half a day</li>
    </ul>
  );
}
