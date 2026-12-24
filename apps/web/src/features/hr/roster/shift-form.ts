import type { ShiftTimes } from '@/hooks/use-hr-setup';
import { shiftLength, typedTime } from './shift-times';

export type TimesForm = { starts: string; ends: string; restFrom: string; restTo: string; graceMinutes: string };

export const NO_TIMES: TimesForm = { starts: '', ends: '', restFrom: '', restTo: '', graceMinutes: '0' };
export const TIME_FIELDS = ['starts', 'ends', 'restFrom', 'restTo', 'graceMinutes'];

export const timesFormOf = (times: ShiftTimes): TimesForm => ({
  starts: times.starts, ends: times.ends, restFrom: times.restFrom ?? '', restTo: times.restTo ?? '', graceMinutes: String(times.graceMinutes),
});

/** What is sent. Only for a form without problems. */
export const timesOf = (form: TimesForm): ShiftTimes => ({
  starts: typedTime(form.starts)!,
  ends: typedTime(form.ends)!,
  restFrom: typedTime(form.restFrom),
  restTo: typedTime(form.restTo),
  graceMinutes: Number(form.graceMinutes),
});

/** Length and warnings while typing. Null until the times are complete. */
export function lengthWhileTyping(form: TimesForm) {
  const [starts, ends, restFrom, restTo] = [typedTime(form.starts), typedTime(form.ends), typedTime(form.restFrom), typedTime(form.restTo)];
  if (!starts || !ends) return null;
  // A rest that is half typed must not be read as no rest.
  if ((form.restFrom.trim() && !restFrom) || (form.restTo.trim() && !restTo) || !restFrom !== !restTo) return null;
  return shiftLength({ starts, ends, restFrom, restTo });
}

/** What is wrong before anything is sent, by field. Whether the times fit together is left to the server. */
export function timesProblems(form: TimesForm): Record<string, string> {
  const problems: Record<string, string> = {};
  const grace = form.graceMinutes.trim();
  if (!typedTime(form.starts)) problems.starts = 'Enter a time like 09:00.';
  if (!typedTime(form.ends)) problems.ends = 'Enter a time like 18:00.';
  if (form.restFrom.trim() || form.restTo.trim()) {
    if (!typedTime(form.restFrom)) problems.restFrom = 'Enter a time like 13:00, or leave both empty.';
    if (!typedTime(form.restTo)) problems.restTo = 'Enter a time like 14:00, or leave both empty.';
  }
  if (!/^\d+$/.test(grace) || Number(grace) > 120) problems.graceMinutes = 'Enter whole minutes, from 0 to 120.';
  return problems;
}
