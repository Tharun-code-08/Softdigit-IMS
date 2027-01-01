import type { HrRequest } from '@/lib/hr/answer-request';
import type { Shift, ShiftTimes, ShiftVersion } from '@/lib/hr/roster-types';
import { shiftLength } from '@/lib/hr/shift-times';

/** What is typed for a shift, and what is sent. The website's features/hr/roster/shift-form and ShiftDialogs. A time is HH:MM, or '' while there is none. */

export type TimesForm = { starts: string; ends: string; restFrom: string; restTo: string; graceMinutes: string };
export type NewShiftForm = TimesForm & { name: string };
export type NewTimesForm = TimesForm & { validFrom: string };

export const NO_TIMES: TimesForm = { starts: '', ends: '', restFrom: '', restTo: '', graceMinutes: '0' };
export const timesFormOf = ({ starts, ends, restFrom, restTo, graceMinutes }: ShiftTimes): TimesForm => ({ starts, ends, restFrom: restFrom ?? '', restTo: restTo ?? '', graceMinutes: String(graceMinutes) });

/** What is sent. Only for a form without problems. */
const timesOf = ({ starts, ends, restFrom, restTo, graceMinutes }: TimesForm): ShiftTimes => ({ starts, ends, restFrom: restFrom || null, restTo: restTo || null, graceMinutes: Number(graceMinutes) });

/** Length and warnings of what is typed so far. Null until the times are complete: half a rest must not be read as no rest. */
export function lengthWhileTyping({ starts, ends, restFrom, restTo }: TimesForm): ReturnType<typeof shiftLength> {
  if (!starts || !ends || !restFrom !== !restTo) return null;
  return shiftLength({ starts, ends, restFrom: restFrom || null, restTo: restTo || null });
}

export const NAME_MISSING = 'Enter a name.';
/** What is wrong before anything is sent, by field. Whether the times fit together is left to the server. */
export const TIMES_MISSING = {
  starts: 'Enter a time like 09:00.',
  ends: 'Enter a time like 18:00.',
  restFrom: 'Enter a time like 13:00, or leave both empty.',
  restTo: 'Enter a time like 14:00, or leave both empty.',
  graceMinutes: 'Enter whole minutes, from 0 to 120.',
} as const;
export function timesProblems({ starts, ends, restFrom, restTo, graceMinutes }: TimesForm): Record<string, string> {
  const grace = graceMinutes.trim();
  const isWrong: Record<keyof TimesForm, boolean> = {
    starts: !starts, ends: !ends, restFrom: !restFrom && restTo !== '', restTo: !restTo && restFrom !== '', graceMinutes: !/^\d+$/.test(grace) || Number(grace) > 120,
  };
  return Object.fromEntries((Object.keys(isWrong) as (keyof TimesForm)[]).filter((field) => isWrong[field]).map((field) => [field, TIMES_MISSING[field]]));
}

export const newShiftProblems = (form: NewShiftForm) => ({ ...(form.name.trim() ? {} : { name: NAME_MISSING }), ...timesProblems(form) });
export const newTimesProblems = (form: NewTimesForm) => ({ ...(form.validFrom ? {} : { validFrom: 'Choose the first day with the new times.' }), ...timesProblems(form) });

const SHIFTS = '/shifts';
const pathOf = ({ id }: Pick<Shift, 'id'>) => `${SHIFTS}/${encodeURIComponent(id)}`;
/** Two shifts in use cannot have one name, and a second change for a day takes the place of the first, so none of these is saved twice. */
export const addShiftRequest = (form: NewShiftForm): HrRequest => ({ path: SHIFTS, body: { name: form.name.trim(), ...timesOf(form) }, isOne: true });
export const renameShiftRequest = (shift: Pick<Shift, 'id'>, name: string): HrRequest => ({ method: 'PATCH', path: pathOf(shift), body: { name: name.trim() }, isOne: true });
export const archiveShiftRequest = (shift: Pick<Shift, 'id'>, archived: boolean): HrRequest => ({ method: 'PATCH', path: pathOf(shift), body: { archived }, isOne: true });
export const newTimesRequest = (shift: Pick<Shift, 'id'>, form: NewTimesForm): HrRequest => ({ path: `${pathOf(shift)}/versions`, body: { ...timesOf(form), validFrom: form.validFrom }, isOne: true });
export const takeBackTimesRequest = (shift: Pick<Shift, 'id'>, version: Pick<ShiftVersion, 'id'>): HrRequest => ({ method: 'DELETE', path: `${pathOf(shift)}/versions/${encodeURIComponent(version.id)}`, isOne: true });
