/**
 * What follows from the times of a shift. No database here: the roster, the check-in and the pay need the same answers.
 * Times are minutes after midnight in the company's time zone. An end before the start is on the next day.
 */
export type ShiftTimes = { starts: number; ends: number; restFrom: number | null; restTo: number | null };

export const SHIFT_WARNINGS = ['WORK_OVER_8_HOURS', 'REST_TOO_SHORT', 'SPAN_OVER_12_HOURS'] as const;
export type ShiftWarning = (typeof SHIFT_WARNINGS)[number];

const HOUR = 60;
const DAY = 24 * HOUR;
/** The Tamil Nadu limits. */
const MAX_WORK = 8 * HOUR;
const MAX_STRETCH = 4 * HOUR;
const MIN_REST = 1 * HOUR;
const MAX_SPAN = 12 * HOUR;

export const toMinutes = (time: string) => Number(time.slice(0, 2)) * HOUR + Number(time.slice(3, 5));
export const toTime = (minutes: number) => `${String(Math.floor(minutes / HOUR)).padStart(2, '0')}:${String(minutes % HOUR).padStart(2, '0')}`;

/** Minutes from the start of the shift until a time, so that times after midnight come later. */
const intoShift = (times: ShiftTimes, time: number) => (time - times.starts + DAY) % DAY;

/** From start to end, and the rest as minutes into the shift. */
function layout(times: ShiftTimes) {
  const rest = times.restFrom === null || times.restTo === null ? null : { from: intoShift(times, times.restFrom), to: intoShift(times, times.restTo) };
  return { span: intoShift(times, times.ends), rest };
}

/** The first time that cannot be, by its name in the body; null when all fit together. */
export function wrongTime(times: ShiftTimes): { field: keyof ShiftTimes; message: string } | null {
  if (times.starts === times.ends) return { field: 'ends', message: 'The end cannot be the same as the start.' };
  if (times.restFrom === null && times.restTo !== null) return { field: 'restFrom', message: 'Say when the rest starts, or leave both rest times empty.' };
  if (times.restFrom !== null && times.restTo === null) return { field: 'restTo', message: 'Say when the rest ends, or leave both rest times empty.' };
  const { span, rest } = layout(times);
  if (!rest) return null;
  if (rest.from >= span) return { field: 'restFrom', message: 'The rest must start inside the shift.' };
  if (rest.to <= rest.from || rest.to > span) return { field: 'restTo', message: 'The rest must end after its start and inside the shift.' };
  if (rest.to - rest.from === span) return { field: 'restTo', message: 'The rest cannot fill the whole shift.' };
  return null;
}

/** For times that passed wrongTime. */
export function shiftHours(times: ShiftTimes): { overnight: boolean; workMinutes: number; warnings: ShiftWarning[] } {
  const { span, rest } = layout(times);
  const restMinutes = rest ? rest.to - rest.from : 0;
  const workMinutes = span - restMinutes;
  // A shorter rest is no work, but the stretch goes on after it.
  const stretches = rest && restMinutes >= MIN_REST ? [rest.from, span - rest.to] : [workMinutes];
  const warnings: ShiftWarning[] = [];
  if (workMinutes > MAX_WORK) warnings.push('WORK_OVER_8_HOURS');
  if (stretches.some((minutes) => minutes > MAX_STRETCH)) warnings.push('REST_TOO_SHORT');
  if (span > MAX_SPAN) warnings.push('SPAN_OVER_12_HOURS');
  return { overnight: times.ends < times.starts, workMinutes, warnings };
}

/** A version holds from its first day until the next one starts; without a day it holds from any day. */
export type FromDay = { validFrom: Date | null };

/** The version that holds on a day (UTC midnight, as `@db.Date` columns hold it). */
export function versionOn<T extends FromDay>(versions: readonly T[], day: Date): T | undefined {
  return newestFirst(versions).find(({ validFrom }) => !validFrom || validFrom <= day);
}

export const newestFirst = <T extends FromDay>(versions: readonly T[]): T[] =>
  [...versions].sort((a, b) => (b.validFrom?.getTime() ?? -Infinity) - (a.validFrom?.getTime() ?? -Infinity));
