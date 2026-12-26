import type { PermissionCount, PermissionStep, PermissionTimes } from '@/hooks/use-hr-permission';
import { lengthText } from '../attendance/day-text';
import { formatDay, isTime } from '../data/dates';
import { daysText, stepText } from '../leave/leave-text';

/** "Wed 16 Dec 2026, 16:00 to 18:00" */
export const timesText = ({ date, from, to }: PermissionTimes) => `${formatDay(date)}, ${from} to ${to}`;

/** "2 h 30 min, 30 min unpaid" */
export const minutesText = (minutes: number, unpaid: number) => `${lengthText(minutes)}${!unpaid ? '' : unpaid === minutes ? ', unpaid' : `, ${lengthText(unpaid)} unpaid`}`;
export const permissionText = ({ minutes, over }: Pick<PermissionCount, 'minutes' | 'over'>) => minutesText(minutes, over?.minutes ?? 0);

/** What it would take: "2 h 30 min. The 2nd of 2 this month. 30 min are above the longest time of 2 h, and unpaid." */
export function countText({ minutes, usedAfter, perMonth, longestMinutes, over }: PermissionCount): string {
  const above = over && (over.why === 'MONTH_USED' ? `The month has only ${perMonth}, so all of it is unpaid.` : `${lengthText(over.minutes)} above the longest time of ${lengthText(longestMinutes)}, and so unpaid.`);
  return [`${lengthText(minutes)}.`, `Number ${usedAfter} of the month, of ${perMonth}.`, above].filter(Boolean).join(' ');
}

/** "Half a day of Casual, the second half. 4.5 days left now." */
export function halfDayText({ shortName, part, left, unpaidDays }: NonNullable<NonNullable<PermissionCount['over']>['halfDay']>): string {
  return [`Half a day of ${shortName}, the ${part === 'FIRST' ? 'first' : 'second'} half.`, left !== null && `${daysText(left)} left now.`, unpaidDays > 0 && 'The balance does not cover it, so it is unpaid.'].filter(Boolean).join(' ');
}

export const permissionStepText = (step: PermissionStep) => (step.kind === 'RECOUNTED' ? 'Paid now, because another one of the month was cancelled' : stepText({ ...step, before: null }));

/** What is wrong with the times before the server is asked. */
export function wrongTimes({ from, to }: Pick<PermissionTimes, 'from' | 'to'>): Record<string, string> {
  const wrong = 'Use a time like 16:30.';
  return { ...(!isTime(from) && { from: wrong }), ...(!isTime(to) && { to: wrong }) };
}
