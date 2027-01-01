import { HrButtons, HrStatuses, HrText } from '@/components/hr/HrParts';
import type { MonthDay } from '@/lib/hr/attendance-types';
import { lengthText, resultOf } from '@/lib/hr/day-text';

/** The result of a day, with both halves when they differ, and how late. The website's attendance/DayBadges. */
export function HrDayResults({ day }: { day: Pick<MonthDay, 'state' | 'first' | 'second' | 'leave' | 'lateMinutes'> }) {
  const results = resultOf(day);
  return (
    <>
      {results.length === 1 ? <HrStatuses statuses={results} /> : results.map((status, index) => (
        <HrButtons key={index}>
          <HrText tone="muted">{index === 0 ? 'First half' : 'Second half'}</HrText>
          <HrStatuses statuses={[status]} />
        </HrButtons>
      ))}
      {day.lateMinutes > 0 ? <HrText>{`Late ${lengthText(day.lateMinutes)}`}</HrText> : null}
    </>
  );
}
