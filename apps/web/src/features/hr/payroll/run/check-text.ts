import type { Finding } from '@/hooks/use-payroll';
import { formatLongDay } from '../../data/dates';

/** 'Sunday 31 January 2027' */
export const longDay = (day: string) => formatLongDay(day).replace(',', '');
export const NOTHING_IN_BOOKS = 'Nothing of this run goes into the books.';
/** Of a leaver or an extra run. */
export const NOT_BOOKED = 'This run and its payments are not in the books. Ask your accountant to enter them.';

/** In the order of the page. A code that this page does not know stands under the last one, so no point is ever left out. */
const GROUPS: [title: string, codes: string[]][] = [
  ['People', ['JOINED', 'LEFT', 'LEFT_OUT', 'NEVER_CHECKED_IN', 'SAME_PHONE', 'SAME_ID']],
  ['Bank accounts', ['NO_BANK', 'NEW_BANK', 'SAME_ACCOUNT']],
  ['Pay', ['NET_CHANGED', 'MISSED_MONTH', 'EMPLOYED_CHANGED', 'ARREARS_TWICE', 'TOO_FAR_BACK', 'LEFT_OWED', 'PAID_ELSEWHERE', 'LEAVE_PAID_BEFORE', 'PAY_GAP', 'FEW_HOURS', 'ONLY_FREE_DAYS', 'DAY_OFF_BEFORE', 'NO_SHIFT_DAYS', 'OVER_HALF', 'HELD']],
  ['PF, ESI and taxes', ['COVER_CHANGED', 'INCOME_TAX_LIKELY', 'NO_PAN', 'PT_MOVED', 'PT_OVER_LIMIT', 'PT_WITH_OWNER']],
];
const OTHER = 'Other points';

/** The points under their headings, without the headings that have none. */
export function inGroups(points: Finding[]): { title: string; points: Finding[] }[] {
  const titleOf = ({ code }: Finding) => GROUPS.find(([, codes]) => codes.includes(code))?.[0] ?? OTHER;
  return [...GROUPS.map(([title]) => title), OTHER]
    .map((title) => ({ title, points: points.filter((point) => titleOf(point) === title) }))
    .filter(({ points: found }) => found.length > 0);
}

const points = (count: number, one: string, many: string) => (count === 1 ? `1 point ${one}` : `${count} points ${many}`);

/** Why the run cannot be sent for review yet. Empty: it can. */
export function whyNotSend({ hasPayslips, upToDate, toFix, open }: { hasPayslips: boolean; upToDate: boolean; toFix: number; open: number }): string {
  if (!hasPayslips) return 'Calculate first.';
  if (!upToDate) return 'Calculate again first.';
  if (toFix > 0) return `${points(toFix, 'must', 'must')} be put right first.`;
  return open > 0 ? `${points(open, 'is', 'are')} not ticked yet.` : '';
}

/** Where a list ends for somebody who is not told everything. */
export const NOT_TOLD = 'Points about bank accounts, ID numbers and attendance are for the Owner and HR.';
