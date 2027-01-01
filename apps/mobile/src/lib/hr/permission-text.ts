import { lengthText } from '@/lib/hr/day-text';
import { formatDay } from '@/lib/hr/dates';
import { daysText, deciderText, stepText } from '@/lib/hr/leave-text';
import type { RecordAs } from '@/lib/hr/leave-types';
import type { HalfDay, OverChoice, PermissionCount, PermissionPreview, PermissionRow, PermissionStep, PermissionTimes } from '@/lib/hr/permission-types';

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

/** "Half a day of Casual, the second half. 4.5 days left now." */
export function halfDayText({ shortName, part, left, unpaidDays }: HalfDay): string {
  return [`Half a day of ${shortName}, the ${part === 'FIRST' ? 'first' : 'second'} half.`, left !== null && `${daysText(left)} left now.`, unpaidDays > 0 && 'The balance does not cover it, so it is unpaid.'].filter(Boolean).join(' ');
}

export const permissionStepText = (step: PermissionStep) => (step.kind === 'RECOUNTED' ? 'Paid now, because another one of the month was cancelled' : stepText({ ...step, before: null }));

/** What an entry would take, and who decides about the choice that is made: leave can go another way than permission. */
export function previewText(count: PermissionPreview, choice: OverChoice): string {
  const halfDay = count.over?.halfDay;
  const decides = halfDay && choice === 'HALF_DAY_LEAVE' ? halfDay.decides : count.decides;
  return `${countText(count)}${decides ? ` ${deciderText(decides)} decides.` : ''}`;
}
/** What can happen with the time above the limits. */
export const overChoices = (halfDay: HalfDay): { value: OverChoice; title: string; body?: string }[] => [
  { value: 'UNPAID', title: 'It is unpaid' }, { value: 'HALF_DAY_LEAVE', title: 'Take half a day of leave instead', body: halfDayText(halfDay) },
];
export const PERMISSION_VERB: Record<RecordAs, { label: string; done: string }> = { RECORDED: { label: 'Record', done: 'Permission recorded' }, FILED: { label: 'Send', done: 'Permission sent' } };

/** Below the times in the month, beside how it stands: what an approved one takes, and who has one that waits. */
export function listedText({ status, count, waitingFor }: Pick<PermissionRow['requests'][number], 'status' | 'count' | 'waitingFor'>): string | undefined {
  if (status === 'APPROVED') return permissionText(count);
  return waitingFor ? `Waits for ${deciderText(waitingFor)}` : undefined;
}

const IS_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What is wrong with the times before the server is asked. */
export function wrongTimes({ from, to }: Pick<PermissionTimes, 'from' | 'to'>): Record<string, string> {
  const wrong = 'Use a time like 16:30.';
  return { ...(!IS_TIME.test(from) && { from: wrong }), ...(!IS_TIME.test(to) && { to: wrong }) };
}
