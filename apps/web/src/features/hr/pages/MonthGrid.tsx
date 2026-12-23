import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { addDays, daysInMonth, formatDay } from '../data/dates';
import type { DayCode } from '../data/types';
import { Avatar, Card } from '../ui/basics';
import { HrIcon, type HrIconName } from '../ui/icons';

type Mark = { label: string; icon: HrIconName; ink: string };

export const DAY_MARKS: Record<Exclude<DayCode, '.'>, Mark> = {
  P: { label: 'Present', icon: 'check', ink: 'text-hr-success' },
  L: { label: 'Late', icon: 'clock', ink: 'text-hr-warning' },
  A: { label: 'Absent', icon: 'close', ink: 'text-hr-danger' },
  V: { label: 'Leave', icon: 'sun', ink: 'text-hr-info' },
  H: { label: 'Holiday', icon: 'star', ink: 'text-hr-accent' },
  W: { label: 'Week off', icon: 'minus', ink: 'text-hr-muted' },
  R: { label: 'Needs review', icon: 'warning', ink: 'text-hr-warning' },
};

type Row = { employeeId: string; name: string; days: DayCode[] };

type MonthGridProps = {
  caption: string;
  month: string;
  today: string;
  rows: Row[];
  extra?: { header: string; cell: (row: Row) => ReactNode }[];
  onDay?: (row: Row, date: string) => void;
};

/** One row a person, one narrow column a day. Each mark is an icon with its word for screen readers and on hover. */
export function MonthGrid({ caption, month, today, rows, extra = [], onDay }: MonthGridProps) {
  const days = Array.from({ length: daysInMonth(month) }, (_, index) => addDays(`${month}-01`, index));
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse">
          <caption className="sr-only">{caption}</caption>
          <colgroup><col style={{ width: 208 }} />{days.map((day) => <col key={day} style={{ width: 24 }} />)}{extra.map((column) => <col key={column.header} style={{ width: 54 }} />)}<col /></colgroup>
          <thead>
            <tr className="hr-caption bg-hr-subtle text-hr-muted">
              <th scope="col" className="py-2 pl-4 text-left font-normal">Name</th>
              {days.map((day, index) => <th key={day} scope="col" className={cn('py-2 text-center font-normal', day === today && 'font-medium text-hr-ink')}>{index + 1}</th>)}
              {extra.map((column) => <th key={column.header} scope="col" className="py-2 pl-2 text-left font-normal">{column.header}</th>)}
              <td />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.employeeId} className="border-t border-hr-pressed">
                <th scope="row" className="py-1.5 pl-4 text-left font-normal">
                  <span className="flex min-h-8 items-center gap-2.5"><Avatar name={row.name} /><span className="hr-sub min-w-0">{row.name}</span></span>
                </th>
                {row.days.map((code, index) => {
                  if (code === '.') return <td key={days[index]} />;
                  const mark = DAY_MARKS[code];
                  const text = `${formatDay(days[index])}: ${mark.label}`;
                  return (
                    <td key={days[index]} className={cn('p-0 text-center', mark.ink)}>
                      {onDay && code !== 'H' && code !== 'W'
                        ? <button type="button" title={text} aria-label={`${row.name}, ${text}`} onClick={() => onDay(row, days[index])} className="inline-flex size-6 items-center justify-center rounded-md hover:bg-hr-subtle"><HrIcon name={mark.icon} size={14} /></button>
                        : <span title={text} className="inline-flex size-6 items-center justify-center"><HrIcon name={mark.icon} size={14} aria-label={mark.label} /></span>}
                    </td>
                  );
                })}
                {extra.map((column) => <td key={column.header} className="hr-sub pl-2">{column.cell(row)}</td>)}
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function Legend({ codes, names = {} }: { codes: Exclude<DayCode, '.'>[]; names?: Partial<Record<DayCode, string>> }) {
  return (
    <ul className="hr-foot flex gap-4 text-hr-muted">
      {codes.map((code) => <li key={code} className="flex items-center gap-1.5"><HrIcon name={DAY_MARKS[code].icon} size={14} className={DAY_MARKS[code].ink} />{names[code] ?? DAY_MARKS[code].label}</li>)}
    </ul>
  );
}
