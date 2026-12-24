import type { Shift, ShiftVersion } from '@/hooks/use-hr-setup';
import { addDays, formatDate, formatRange } from '../data/dates';

export const currentOf = (shift: Shift) => shift.versions.find((version) => version.state === 'CURRENT')!;
/** The changes that have not started, the next one first. */
export const comingOf = (shift: Shift) => shift.versions.filter((version) => version.state === 'COMING').reverse();

export const timesText = ({ starts, ends, overnight }: ShiftVersion) => `${starts} to ${ends}${overnight ? ', next day' : ''}`;
export const restText = ({ restFrom, restTo }: ShiftVersion) => (restFrom ? `${restFrom} to ${restTo}` : 'None');

/** "5 Jan", with the year once that could be meant for another year. */
export const shortDay = (day: string, today: string) => (day < addDays(today, 360) ? formatRange(day, day) : formatDate(day));

/** "10:00 to 19:00", with the rest and the grace when they differ from the times before it. */
export function changeText(version: ShiftVersion, before: ShiftVersion) {
  const rest = restText(version) === restText(before) ? '' : (version.restFrom ? `, rest ${restText(version)}` : ', no rest');
  const grace = version.graceMinutes === before.graceMinutes ? '' : `, grace ${version.graceMinutes} min`;
  return timesText(version) + rest + grace;
}
