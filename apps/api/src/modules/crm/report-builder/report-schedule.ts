import { z } from 'zod';
import { calendarDateIn, startOfDayIn, toDateOnly } from '../../../common/utils/business-date';
import { FORMATS } from './report-file';

/** When a report is emailed, in the company's own time, and to which of its people. */
export const scheduleSchema = z.strictObject({
  every: z.enum(['day', 'week', 'month']),
  hour: z.number().int().min(0).max(23),
  /** 1 is Monday. Of a weekly report. */
  weekday: z.number().int().min(1).max(7).default(1),
  /** Of a monthly report; no month lacks day 28. */
  monthDay: z.number().int().min(1).max(28).default(1),
  format: z.enum(FORMATS),
  recipients: z.array(z.string().uuid()).min(1).max(20),
});
export type Schedule = z.infer<typeof scheduleSchema>;

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** The first time the schedule comes after `after`. */
export function nextSend(schedule: Pick<Schedule, 'every' | 'hour' | 'weekday' | 'monthDay'>, after: Date, timeZone: string): Date {
  const today = toDateOnly(calendarDateIn(after, timeZone)).getTime();
  for (let ahead = 0; ahead <= 62; ahead += 1) {
    const day = new Date(today + ahead * DAY);
    if (schedule.every === 'week' && ((day.getUTCDay() + 6) % 7) + 1 !== schedule.weekday) continue;
    if (schedule.every === 'month' && day.getUTCDate() !== schedule.monthDay) continue;
    const at = new Date(startOfDayIn(day.toISOString().slice(0, 10), timeZone).getTime() + schedule.hour * HOUR);
    if (at.getTime() > after.getTime()) return at;
  }
  throw new Error('The schedule never comes');
}
