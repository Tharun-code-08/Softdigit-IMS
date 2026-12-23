import type { ShiftTimes, ShiftVersion, ShiftWarning } from '@/hooks/use-hr-setup';
import { isTime, minutesOf } from '../data/dates';

const DAY = 24 * 60;
const HOUR = 60;

/** The limits of Tamil Nadu. They warn and never stop a save. */
export const WARNING_TEXT: Record<ShiftWarning, string> = {
  WORK_OVER_8_HOURS: 'More than 8 hours of work, the limit in Tamil Nadu.',
  REST_TOO_SHORT: 'More than 4 hours of work without one hour of rest, the limit in Tamil Nadu.',
  SPAN_OVER_12_HOURS: 'More than 12 hours from start to end, the limit in Tamil Nadu.',
};

/** What was typed as HH:MM, with 9:00 read as 09:00. Null when it is not a time. */
export function typedTime(text: string): string | null {
  const time = text.trim().replace(/^\d:/, '0$&');
  return isTime(time) ? time : null;
}

/**
 * Length and warnings of a shift, by the same rule as the server. Null when the times do not make a shift: start and end
 * are the same, or the rest is not inside it or fills it.
 */
export function shiftLength({ starts, ends, restFrom, restTo }: Omit<ShiftTimes, 'graceMinutes'>): Pick<ShiftVersion, 'overnight' | 'workMinutes' | 'warnings'> | null {
  if (starts === ends) return null;
  // Minutes since the start, so midnight needs no care.
  const sinceStart = (time: string) => (minutesOf(time) - minutesOf(starts) + DAY) % DAY;
  const span = sinceStart(ends);
  const [restStarts, restEnds] = restFrom && restTo ? [sinceStart(restFrom), sinceStart(restTo)] : [0, 0];
  if (restEnds > span || restStarts > restEnds || (restFrom && restStarts === restEnds)) return null;
  if (restEnds - restStarts === span) return null;
  const rest = restEnds - restStarts;
  const workMinutes = span - rest;
  const longestStretch = rest >= HOUR ? Math.max(restStarts, span - restEnds) : workMinutes;
  const warnings: ShiftWarning[] = [];
  if (workMinutes > 8 * HOUR) warnings.push('WORK_OVER_8_HOURS');
  if (longestStretch > 4 * HOUR) warnings.push('REST_TOO_SHORT');
  if (span > 12 * HOUR) warnings.push('SPAN_OVER_12_HOURS');
  return { overnight: ends < starts, workMinutes, warnings };
}
