import { lengthText } from '@/lib/hr/day-text';
import { formatDay } from '@/lib/hr/dates';
import { stepText } from '@/lib/hr/leave-text';
import type { PermissionCount, PermissionStep, PermissionTimes } from '@/lib/hr/permission-types';

/** The words for permission, from the website's features/hr/permission/permission-text. */

/** "Wed 16 Dec 2026, 16:00 to 18:00" */
export const timesText = ({ date, from, to }: PermissionTimes) => `${formatDay(date)}, ${from} to ${to}`;

/** "2 h 30 min, 30 min unpaid" */
export const minutesText = (minutes: number, unpaid: number) => `${lengthText(minutes)}${!unpaid ? '' : unpaid === minutes ? ', unpaid' : `, ${lengthText(unpaid)} unpaid`}`;
export const permissionText = ({ minutes, over }: Pick<PermissionCount, 'minutes' | 'over'>) => minutesText(minutes, over?.minutes ?? 0);

/** What it would take: "2 h 30 min. Number 2 of the month, of 2. 30 minutes above the longest time of 2 h, and so unpaid." */
export function countText({ minutes, usedAfter, perMonth, longestMinutes, over }: PermissionCount): string {
  const above = over && (over.why === 'MONTH_USED' ? `The month has only ${perMonth}, so all of it is unpaid.` : `${lengthText(over.minutes)} above the longest time of ${lengthText(longestMinutes)}, and so unpaid.`);
  return [`${lengthText(minutes)}.`, `Number ${usedAfter} of the month, of ${perMonth}.`, above].filter(Boolean).join(' ');
}

export const permissionStepText = (step: PermissionStep) => (step.kind === 'RECOUNTED' ? 'Paid now, because another one of the month was cancelled' : stepText({ ...step, before: null }));
