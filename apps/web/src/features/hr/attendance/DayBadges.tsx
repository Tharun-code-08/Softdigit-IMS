import type { DayRow, MonthDay } from '@/hooks/use-attendance';
import { Badge } from '../ui/basics';
import { flagsOf, lengthText, resultOf } from './day-text';

/** The result of the day, with both halves when they differ, and how late. */
export function ResultBadges({ day }: { day: Pick<MonthDay, 'state' | 'first' | 'second' | 'leave' | 'lateMinutes'> }) {
  const results = resultOf(day);
  return (
    <span className="flex flex-col items-start gap-1">
      {results.length === 1 ? <Badge status={results[0]} /> : results.map((status, index) => (
        <span key={index} className="flex flex-wrap items-center gap-1">
          <span className="hr-caption text-hr-muted">{index === 0 ? 'First half' : 'Second half'}</span>
          <Badge status={status} />
        </span>
      ))}
      {day.lateMinutes > 0 && <span className="hr-caption text-hr-warning">Late {lengthText(day.lateMinutes)}</span>}
    </span>
  );
}

export function FlagBadges({ row }: { row: Pick<DayRow, 'day' | 'waiting'> }) {
  const flags = flagsOf(row);
  if (flags.length === 0) return <span className="text-hr-muted">None</span>;
  return <span className="flex flex-wrap gap-1">{flags.map((status) => <Badge key={status} status={status} />)}</span>;
}
