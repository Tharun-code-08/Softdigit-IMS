import { cn } from '@/lib/cn';
import type { MonthDay, MonthRow } from '@/hooks/use-attendance';
import { formatDay, formatMonth } from '../data/dates';
import { noteTyping } from '../door/typing';
import { HrIcon } from '../ui/icons';
import { STATUS, type StatusName, type Tone } from '../ui/status';
import { PersonCell } from '../ui/table';
import { monthDayText, resultOf } from './day-text';

const NAME_WIDTH = 208;
const DAY_WIDTH = 26;
const COUNT_WIDTH = 64;
const INK: Record<Tone, string> = {
  neutral: 'text-hr-muted', accent: 'text-hr-accent', info: 'text-hr-info', success: 'text-hr-success', warning: 'text-hr-warning', danger: 'text-hr-danger',
};

/** The marks of a cell: one, or one for each half when they differ. A late day has the mark of late. */
const marksOf = (day: MonthDay): StatusName[] => {
  const results = resultOf(day);
  return day.lateMinutes > 0 && results.length === 1 && results[0] === 'present' ? ['late'] : results;
};
/** Attendance says nothing about the day: it is still to come, or before the first one. Leave can stand on it all the same. */
const isEmpty = ({ state }: MonthDay) => state === 'NO_ATTENDANCE' || state === 'COMING';
const hasMark = (day: MonthDay) => !isEmpty(day) || !!day.leave;

export type ChosenDay = { employeeId: string; name: string; date: string };
export const keyOf = ({ employeeId, date }: Pick<ChosenDay, 'employeeId' | 'date'>) => `${employeeId} ${date}`;

/** Choosing days in place of opening them. */
type Choosing = { chosen: ReadonlyMap<string, ChosenDay>; onChange: (chosen: Map<string, ChosenDay>) => void };
type MonthTableProps = { month: string; today: string; rows: MonthRow[]; onOpen: (row: MonthRow, day: MonthDay) => void; choosing?: Choosing };

/** One row a person, one narrow column a day. On a narrow window it scrolls sideways while the names stay. */
export function MonthTable({ month, today, rows, onOpen, choosing }: MonthTableProps) {
  const dates = rows[0]?.days.map((day) => day.date) ?? [];
  const daysOf = (row: MonthRow, days = row.days) => days.filter((day) => !isEmpty(day)).map((day): ChosenDay => ({ employeeId: row.employeeId, name: row.name, date: day.date }));
  /**
   * In a whole row or date: "Present" on a day off or a holiday means extra work, so HR chooses these days one by one.
   * A holiday stays one for somebody who has a shift on it, and leave is changed in the leave.
   */
  const withoutFree = (days: MonthDay[]) => days.filter(({ kind, holiday, leave }) => kind !== 'OFF' && kind !== 'HOLIDAY' && !holiday && !leave);
  /** Chooses all of them, or none when all are chosen already. */
  function toggle(days: ChosenDay[], button: Element) {
    // Pressing a button sends no change event, and the choice has to outlast the lock of the HR pages.
    noteTyping(button);
    const next = new Map(choosing!.chosen);
    const all = days.every((day) => next.has(keyOf(day)));
    for (const day of days) { if (all) next.delete(keyOf(day)); else next.set(keyOf(day), day); }
    choosing!.onChange(next);
  }

  return (
    <div role="region" aria-label={`Attendance for ${formatMonth(month)}`} tabIndex={0} className="overflow-x-auto" style={{ scrollPaddingLeft: NAME_WIDTH }}>
      <table data-mobile="scroll" style={{ minWidth: NAME_WIDTH + dates.length * DAY_WIDTH + 3 * COUNT_WIDTH }} className="w-full table-fixed border-collapse">
        <caption className="sr-only">Attendance for {formatMonth(month)}</caption>
        <colgroup><col style={{ width: NAME_WIDTH }} />{dates.map((date) => <col key={date} />)}{[1, 2, 3].map((n) => <col key={n} style={{ width: COUNT_WIDTH }} />)}</colgroup>
        <thead>
          <tr className="hr-caption bg-hr-subtle text-hr-muted [&>th]:font-normal">
            <th scope="col" className="sticky left-0 z-10 bg-hr-subtle py-2 pl-4 text-left">Name</th>
            {dates.map((date) => {
              const number = Number(date.slice(8));
              const column = choosing ? rows.flatMap((row) => daysOf(row, withoutFree(row.days.filter((day) => day.date === date)))) : [];
              return (
                <th key={date} scope="col" className={cn('py-2 text-center', date === today && 'text-hr-ink')}>
                  {column.length > 0
                    ? <button type="button" aria-label={`Choose ${formatDay(date)} for everybody shown`} onClick={(event) => toggle(column, event.currentTarget)} className="rounded text-hr-accent hover:underline">{number}</button>
                    : number}
                </th>
              );
            })}
            <th scope="col" className="py-2 pl-2 text-left">Late</th>
            <th scope="col" className="py-2 pl-2 text-left">Absent</th>
            <th scope="col" className="py-2 pl-2 text-left">To look at</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => { const working = choosing ? daysOf(row, withoutFree(row.days)) : []; return (
            <tr key={row.employeeId} className="border-t border-hr-pressed">
              <th scope="row" abbr={row.name} className="sticky left-0 z-10 break-words bg-hr-surface py-1.5 pl-4 text-left">
                <PersonCell name={row.name} sub={row.employeeCode} to={`/hr/employees/${row.employeeId}`} />
                {working.length > 0 && <button type="button" aria-label={`Choose all working days of ${row.name}`} onClick={(event) => toggle(working, event.currentTarget)} className="hr-foot-strong mt-1 block rounded text-hr-accent hover:underline">All working days</button>}
              </th>
              {row.days.map((day) => (
                <td key={day.date} className="p-0 text-center">
                  <Cell
                    name={row.name}
                    day={day}
                    chosen={choosing && choosing.chosen.has(keyOf({ employeeId: row.employeeId, date: day.date }))}
                    onPress={(button) => (choosing ? toggle(daysOf(row, [day]), button) : onOpen(row, day))}
                  />
                </td>
              ))}
              <td className="hr-sub pl-2">{row.late}</td>
              <td className="hr-sub pl-2">{row.absent}</td>
              <td className="hr-sub pl-2">{row.waiting}</td>
            </tr>
          ); })}
        </tbody>
      </table>
    </div>
  );
}

/** `chosen` is undefined while days are opened, not chosen. */
function Cell({ name, day, chosen, onPress }: { name: string; day: MonthDay; chosen?: boolean; onPress: (button: Element) => void }) {
  const text = `${formatDay(day.date)}: ${monthDayText(day)}`;
  if (!hasMark(day)) return <span title={text} className="text-hr-muted"><span aria-hidden="true">{day.state === 'COMING' ? '' : '–'}</span><span className="sr-only">{monthDayText(day)}</span></span>;
  const marks = marksOf(day);
  const icons = marks.map((mark, index) => <HrIcon key={index} name={STATUS[mark].icon} size={marks.length > 1 ? 12 : 14} className={chosen ? 'text-white' : INK[STATUS[mark].tone]} />);
  if (isEmpty(day)) return <span title={text} className="inline-flex size-6 items-center justify-center">{icons}<span className="sr-only">{monthDayText(day)}</span></span>;
  return (
    <button
      type="button"
      title={text}
      aria-label={`${name}, ${text}`}
      aria-pressed={chosen}
      onClick={(event) => onPress(event.currentTarget)}
      className={cn('inline-flex size-6 items-center justify-center rounded-md', chosen ? 'bg-hr-accent' : day.waiting ? 'bg-hr-warning-bg hover:bg-hr-pressed' : 'hover:bg-hr-subtle')}
    >
      {icons}
    </button>
  );
}

/** The marks that stand in these rows, in the order of the first one. */
export function MonthLegend({ rows }: { rows: MonthRow[] }) {
  const marks = [...new Set(rows.flatMap((row) => row.days.filter(hasMark).flatMap(marksOf)))];
  return (
    <ul aria-label="Marks" className="hr-foot flex flex-wrap gap-4 text-hr-muted">
      {marks.map((mark) => <li key={mark} className="flex items-center gap-1.5"><HrIcon name={STATUS[mark].icon} size={14} className={INK[STATUS[mark].tone]} />{STATUS[mark].label}</li>)}
      {rows.some((row) => row.waiting > 0) && <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-flex size-6 rounded-md bg-hr-warning-bg" />Waiting for HR</li>}
    </ul>
  );
}
