import { addDays, formatDate, formatLength, formatRange } from '@/lib/hr/dates';
import type { Shift, ShiftVersion } from '@/lib/hr/roster-types';
import { WARNING_TEXT } from '@/lib/hr/shift-times';

/** What a shift says of itself. The website's features/hr/roster/shift-text, ShiftsPage and ShiftDialogs. */

/** Exactly one version holds today. */
export const currentOf = ({ versions }: Pick<Shift, 'versions'>): ShiftVersion => versions.find(({ state }) => state === 'CURRENT') ?? versions[0];
/** A change that has not started. It always has a first day. */
export type ComingVersion = ShiftVersion & { validFrom: string };
/** The changes that have not started, the next one first. */
export const comingOf = ({ versions }: Pick<Shift, 'versions'>): ComingVersion[] =>
  versions.filter((version): version is ComingVersion => version.state === 'COMING' && version.validFrom !== null).reverse();

export const timesText = ({ starts, ends, overnight }: Pick<ShiftVersion, 'starts' | 'ends' | 'overnight'>): string => `${starts} to ${ends}${overnight ? ', next day' : ''}`;
const restText = ({ restFrom, restTo }: Pick<ShiftVersion, 'restFrom' | 'restTo'>): string => (restFrom ? `${restFrom} to ${restTo}` : 'None');

/** "5 Jan", with the year once that could be meant for another year. */
export const shortDay = (day: string, today: string): string => (day < addDays(today, 360) ? formatRange(day, day) : formatDate(day));

/** "10:00 to 19:00", with the rest and the grace when they differ from the times before it. */
export function changeText(version: ShiftVersion, before: ShiftVersion): string {
  const rest = restText(version) === restText(before) ? '' : version.restFrom ? `, rest ${restText(version)}` : ', no rest';
  const grace = version.graceMinutes === before.graceMinutes ? '' : `, grace ${version.graceMinutes} min`;
  return timesText(version) + rest + grace;
}

const warningsOf = ({ warnings }: ShiftVersion) => warnings.map((warning) => WARNING_TEXT[warning]);
/** The times of today and the limits they break, and below them the same of each change that is coming. */
export function shiftLines(shift: Shift, today: string): string[] {
  const current = currentOf(shift);
  return [
    timesText(current),
    ...warningsOf(current),
    ...comingOf(shift).flatMap((version, index, all) => [`From ${shortDay(version.validFrom, today)}: ${changeText(version, all[index - 1] ?? current)}`, ...warningsOf(version)]),
  ];
}
/** The other columns of the website. */
export function shiftFacts(shift: Shift): { label: string; value: string }[] {
  const current = currentOf(shift);
  return [
    { label: 'Starts', value: current.starts },
    { label: 'Ends', value: current.overnight ? `${current.ends}, next day` : current.ends },
    { label: 'Rest', value: restText(current) },
    { label: 'Grace', value: `${current.graceMinutes} min` },
    { label: 'Hours of work', value: formatLength(current.workMinutes) },
  ];
}

/** What happens to the changes that are already set when another one is saved for `day`. */
export function otherChangesText(shift: Shift, day: string): string {
  const coming = comingOf(shift);
  if (coming.length === 0) return '';
  const sameDay = coming.find(({ validFrom }) => validFrom === day);
  if (sameDay) return `This replaces the change already set for ${formatDate(day)}: ${timesText(sameDay)}.`;
  return `Already set: ${coming.map((version) => `from ${formatDate(version.validFrom)} ${timesText(version)}`).join(', ')}. That stays.`;
}
