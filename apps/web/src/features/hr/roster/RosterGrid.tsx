import { cn } from '@/lib/cn';
import type { RosterDay, RosterRow, UsualShift } from '@/hooks/use-roster';
import { formatDay, formatDayShort, formatWeek } from '../data/dates';
import { RowMenu } from '../ui/dialogs';
import { HrIcon } from '../ui/icons';
import { PersonCell } from '../ui/table';
import { dayLabel, dayText, usualText } from './roster-text';
import { shortDay } from './shift-text';

const NAME_WIDTH = 200;
const DAY_WIDTH = 92;
const MENU_WIDTH = 60;

const LOOK: Record<Exclude<RosterDay['kind'], 'NOT_WORKING'>, string> = {
  SHIFT: 'bg-hr-subtle',
  HOLIDAY: 'bg-hr-accent-subtle text-hr-accent',
  OFF: 'text-hr-muted',
  NO_SHIFT: 'bg-hr-warning-bg text-hr-warning',
};

/** What somebody who may change the roster can press. */
export type RosterActions = {
  openDay: (row: RosterRow, day: RosterDay) => void;
  changeUsual: (row: RosterRow) => void;
  takeBack: (row: RosterRow, usual: UsualShift) => void;
};

/** One row a person, one column a day. On a narrow window it scrolls sideways while the names stay. */
export function RosterGrid({ week, days, today, rows, actions }: { week: string; days: string[]; today: string; rows: RosterRow[]; actions?: RosterActions }) {
  const lastWidth = actions ? MENU_WIDTH : 12;
  return (
    <div role="region" aria-label="Roster of the week" tabIndex={0} className="overflow-x-auto" style={{ scrollPaddingLeft: NAME_WIDTH }}>
      <table data-mobile="scroll" style={{ minWidth: NAME_WIDTH + 7 * DAY_WIDTH + lastWidth }} className="w-full table-fixed border-collapse">
        <caption className="sr-only">Roster for {formatWeek(week)}</caption>
        <colgroup><col style={{ width: NAME_WIDTH }} />{days.map((day) => <col key={day} />)}<col style={{ width: lastWidth }} /></colgroup>
        <thead>
          <tr className="hr-caption bg-hr-subtle text-left text-hr-muted [&>th]:font-normal">
            <th scope="col" className="sticky left-0 z-10 bg-hr-subtle py-2.5 pl-4">Name</th>
            {days.map((day) => <th key={day} scope="col" className={cn('px-1 py-2.5', day === today && 'text-hr-ink')}>{formatDayShort(day).slice(0, -4)}{day === today && ', today'}</th>)}
            {actions ? <th scope="col"><span className="sr-only">Actions</span></th> : <td />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.employeeId} className="border-t border-hr-pressed">
              <th scope="row" abbr={row.name} className="sticky left-0 z-10 break-words bg-hr-surface py-2 pl-4 text-left">
                <PersonCell name={row.name} sub={row.employeeCode} to={`/hr/employees/${row.employeeId}`} />
                <UsualShifts row={row} today={today} onTakeBack={actions && ((usual) => actions.takeBack(row, usual))} />
              </th>
              {row.days.map((day) => <td key={day.date} className="px-1"><DayCell name={row.name} day={day} onOpen={actions && (() => actions.openDay(row, day))} /></td>)}
              <td>{actions && (
                <RowMenu
                  name={row.name}
                  items={[
                    { label: 'Change the usual shift', icon: 'calendar', onSelect: () => actions.changeUsual(row) },
                    ...row.coming.map((usual) => ({ label: `Take back the change from ${shortDay(usual.from, today)}`, icon: 'close' as const, onSelect: () => actions.takeBack(row, usual) })),
                  ]}
                />
              )}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** This button goes with the change it takes back, so the window gives the keyboard back to the menu of the row. */
const focusRowMenu = (button: HTMLElement) => button.closest('tr')?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();

/** The usual shift of today, and the changes that are coming. */
function UsualShifts({ row, today, onTakeBack }: { row: RosterRow; today: string; onTakeBack?: (usual: UsualShift) => void }) {
  return (
    <>
      <span className="hr-foot mt-1 block text-hr-muted">{row.usual ? `Usual: ${usualText(row.usual)}` : 'No usual shift'}</span>
      {row.coming.map((usual) => {
        const day = shortDay(usual.from, today);
        return (
          <span key={usual.id} className="hr-foot mt-1 block text-hr-muted">
            From {day}: {usualText(usual)}
            {onTakeBack && <button type="button" aria-label={`Take it back: the change for ${row.name} from ${day}`} onClick={(event) => { focusRowMenu(event.currentTarget); onTakeBack(usual); }} className="hr-foot-strong block rounded text-hr-accent hover:underline">Take it back</button>}
          </span>
        );
      })}
    </>
  );
}

function DayCell({ name, day, onOpen }: { name: string; day: RosterDay; onOpen?: () => void }) {
  const text = dayText(day);
  if (day.kind === 'NOT_WORKING') {
    return <span title={text} className="flex h-8 items-center justify-center text-hr-muted"><span aria-hidden="true">–</span><span className="sr-only">{text}</span></span>;
  }
  const look = cn('hr-foot-strong flex h-8 w-full items-center justify-center gap-1 rounded-lg px-1', day.kind === 'SHIFT' && day.changed ? 'bg-hr-accent-subtle text-hr-accent' : LOOK[day.kind]);
  const inside = (
    <>
      {day.kind === 'NO_SHIFT' && <HrIcon name="warning" size={14} className="shrink-0" />}
      <span className="truncate">{dayLabel(day)}</span>
      {day.changed && <HrIcon name="edit" size={12} className="shrink-0" />}
    </>
  );
  return (
    <>
      {onOpen
        ? <button type="button" title={text} aria-label={`${name}, ${formatDay(day.date)}: ${text}`} onClick={onOpen} className={cn(look, 'hover:bg-hr-pressed')}>{inside}</button>
        : <span title={text} className={look}><span aria-hidden="true" className="contents">{inside}</span><span className="sr-only">{text}</span></span>}
      {day.shift && day.holiday && <span aria-hidden="true" className="hr-caption mt-1 block truncate text-center text-hr-accent">{day.holiday}</span>}
    </>
  );
}
