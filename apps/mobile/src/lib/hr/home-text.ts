import { stampText } from '@/lib/hr/clock';
import { formatDate, formatMonth, longDate } from '@/lib/hr/dates';
import { actionText, valueText } from '@/lib/hr/history-text';
import type { HomeRun, HrChanged, NameList, OpenDebt, OwnerHome, RunSince } from '@/lib/hr/home-types';
import { owedName } from '@/lib/hr/owed-text';
import { people, rupees } from '@/lib/hr/payroll-format';

/** The words of HR home. The website's features/hr/home/home-text. */

/** "Good morning, Asha", by the clocks of the company. */
export function greeting(name: string, time: string) {
  const hour = Number(time.slice(0, 2));
  const words = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const first = name.trim().split(/\s+/)[0];
  return first ? `${words}, ${first}` : words;
}

/** Why nobody takes it by itself, and how much it is. */
export const debtText = ({ lastDay, left, ...debt }: OpenDebt): string =>
  `${owedName(debt)}: ${rupees(left)} left. ${lastDay ? `Last working day ${longDate(lastDay)}.` : `No month that is still to be paid takes ${debt.kind === 'ADVANCE' ? 'a cut of ' : ''}it.`}`;
/** "Asha Rao, Bala Kumar and 3 more" */
export const namesText = ({ count, people }: NameList): string => `${people.map(({ name }) => name).join(', ')}${count > people.length ? ` and ${count - people.length} more` : ''}`;

/** "24 people, ₹4,10,000 net. ₹12,000 more than November, 1 person more." */
export function runText({ month, people: count, net, before }: HomeRun): string {
  if (count === null) return 'The payslips are not made yet.';
  const now = `${people(count)}, ${rupees(net)} net.`;
  if (!before) return now;
  const isSameYear = before.month.slice(0, 4) === month.slice(0, 4);
  const then = isSameYear ? formatMonth(before.month).slice(0, -5) : formatMonth(before.month);
  const more = Number(before.net);
  const pay = more === 0 ? `The same net pay as in ${then}` : `${rupees(Math.abs(more))} ${more > 0 ? 'more' : 'less'} than ${then}`;
  const staff = before.people === 0 ? 'the same number of people' : `${people(Math.abs(before.people))} ${before.people > 0 ? 'more' : 'fewer'}`;
  return `${now} ${pay}, ${staff}.`;
}

export function sinceText({ at, month }: OwnerHome['since']): string {
  return month ? `Since the payroll of ${formatMonth(month)} was approved, ${stampText(at)}.` : 'In the last 30 days. No payroll run has been approved yet.';
}

/** "Times of a shift changed: Morning" */
export function hrChangedText({ action, thing }: HrChanged): string {
  if (!thing) return actionText(action);
  return `${actionText(action)}: ${action.startsWith('SETTING_') ? valueText('setting', thing) : thing}`;
}

export const missingText = (count: number) => `${count} ${count === 1 ? 'thing is' : 'things are'} missing in the setup list`;
export const notStartedText = (count: number) => (count === 1 ? '1 person works in a shop without attendance.' : `${count} people work in shops without attendance.`);

/** Why an approved run stands under "Late". A run of the payroll of before is paid as a whole. */
export function lateText({ since, due, open, held }: RunSince): string {
  if (open === undefined) return since ? `Approved ${stampText(since)}, and not paid yet` : 'Approved, and not paid yet';
  const waiting = [...(open ? [`${open} ${open === 1 ? 'person is' : 'people are'} not paid yet.`] : []), ...(held ? [`${held} ${held === 1 ? 'salary is' : 'salaries are'} held.`] : [])];
  return [...(waiting.length ? waiting : ['Nobody can be paid by it yet.']), ...(due ? [`Due on ${formatDate(due)}.`] : [])].join(' ');
}
