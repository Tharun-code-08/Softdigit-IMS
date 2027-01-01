import { addMonths, formatMonth, longDayText } from '@/lib/hr/dates';
import { isOtherRun, noTotalText, people, rupees } from '@/lib/hr/payroll-format';
import type { ListedRun } from '@/lib/hr/pay-types';
import type { Finding, FullRun, RunBooks, RunCheck } from '@/lib/hr/run-types';

/** What has to be put right and looked at before a run goes on. The website's features/hr/payroll/run check-text and CheckPart. Which points there are, and who is told which, is up to the server. */

export const NOTHING_IN_BOOKS = 'Nothing of this run goes into the books.';

/** In the order of the page. A code that this page does not know stands under the last one, so no point is ever left out. */
export const GROUPS: readonly (readonly [title: string, codes: readonly string[]])[] = [
  ['People', ['JOINED', 'LEFT', 'LEFT_OUT', 'NEVER_CHECKED_IN', 'SAME_PHONE', 'SAME_ID']],
  ['Bank accounts', ['NO_BANK', 'NEW_BANK', 'SAME_ACCOUNT']],
  ['Pay', ['NET_CHANGED', 'MISSED_MONTH', 'EMPLOYED_CHANGED', 'ARREARS_TWICE', 'TOO_FAR_BACK', 'LEFT_OWED', 'PAID_ELSEWHERE', 'LEAVE_PAID_BEFORE', 'PAY_GAP', 'FEW_HOURS', 'ONLY_FREE_DAYS', 'DAY_OFF_BEFORE', 'NO_SHIFT_DAYS', 'OVER_HALF', 'HELD']],
  ['PF, ESI and taxes', ['COVER_CHANGED', 'INCOME_TAX_LIKELY', 'NO_PAN', 'PT_MOVED', 'PT_OVER_LIMIT', 'PT_WITH_OWNER']],
];
export const OTHER = 'Other points';

/** The points under their headings, without the headings that have none. */
export function inGroups(points: readonly Finding[]): { title: string; points: Finding[] }[] {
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

/** Where a list ends for somebody who is not told everything. Said always, so it tells nothing about whether there are any. */
export const NOT_TOLD = 'Points about bank accounts, ID numbers and attendance are for the Owner and HR.';

/** Which payslips, and which review. */
const stateOf = ({ calculation, reviewedAt }: Pick<RunCheck, 'calculation' | 'reviewedAt'> | Pick<FullRun, 'calculation' | 'reviewedAt'>) => `${calculation ?? '-'} ${reviewedAt ?? '-'}`;
/** The run and its check are two answers, so one of them can be older. '' while they are about the same payslips and the same review. */
export function differenceOf(run: Pick<FullRun, 'calculation' | 'reviewedAt'>, check: Pick<RunCheck, 'calculation' | 'reviewedAt'> | undefined): string {
  return check && stateOf(run) !== stateOf(check) ? `${stateOf(run)} ${stateOf(check)}` : '';
}

/** One line of the page. `none`: said under a heading without points. */
export type CheckRow = { id: string; row: 'title'; title: string; none?: string } | { id: string; row: 'group'; title: string } | { id: string; row: 'point'; part: 'fix' | 'look'; point: Finding };

const counted = (title: string, { length }: readonly Finding[]) => (length > 0 ? `${title} (${length})` : title);
const pointRows = (part: 'fix' | 'look', found: readonly Finding[]) => found.map((point, index): CheckRow => ({ id: `${part} ${index} ${point.hash}`, row: 'point', part, point }));
/** The two lists. In review an empty first one is left out. Of the second nobody can say that there is nothing while nothing was compared. */
export function checkRows({ mustFix, lookAt, comparedWith }: Pick<RunCheck, 'mustFix' | 'lookAt' | 'comparedWith'>, isDraft: boolean): CheckRow[] {
  const fix: CheckRow[] = isDraft || mustFix.length > 0 ? [{ id: 'fix', row: 'title', title: counted('Must be put right', mustFix), ...(mustFix.length ? {} : { none: 'Nothing has to be put right.' }) }, ...pointRows('fix', mustFix)] : [];
  const look: CheckRow[] = lookAt.length > 0 || comparedWith !== null
    ? [{ id: 'look', row: 'title', title: counted('Look at', lookAt), ...(lookAt.length ? {} : { none: 'Nothing to look at.' }) }, ...inGroups(lookAt).flatMap((group): CheckRow[] => [{ id: group.title, row: 'group', title: group.title }, ...pointRows('look', group.points)])]
    : [];
  return [...fix, ...look];
}

/** Without a person it is about the books. */
export const whoOf = ({ name }: Pick<Finding, 'name'>) => name ?? 'Books';
/** What somebody would have to change about themselves. A part without a kind or a shop without a place can be put right by HR, whoever has the point. */
const ABOUT_ONESELF = ['/hr/employees/', '/hr/payroll/opening', 'part=Inputs'];
export const isForOwner = ({ employeeId, link }: Pick<Finding, 'employeeId' | 'link'>, isOwn: (employeeId: string) => boolean) =>
  employeeId !== null && isOwn(employeeId) && ABOUT_ONESELF.some((page) => link?.includes(page));

/** The page on which days are closed is for the Owner and HR. Whoever else sees pay is told so, and does not come to a closed page. */
export const isMonthClose = (link: string | null | undefined): boolean => link?.startsWith('/hr/month-close') === true;
export const WHO_CLOSES = 'Only the Owner and HR close a month.';

/** What nobody could compare. `runs`: those of the same kind, undefined until they are known. */
export function limitsOf(run: Pick<FullRun, 'month' | 'type'>, { comparedWith, unread }: Pick<RunCheck, 'comparedWith' | 'unread'>, runs: readonly Pick<ListedRun, 'month'>[] | undefined): { tone: 'warning' | 'info'; text: string }[] {
  const before = addMonths(run.month, -1);
  const isThere = runs?.some(({ month }) => month === before);
  return [
    ...(unread > 0 ? [{ tone: 'warning' as const, text: `The bank or ID numbers of ${people(unread)} could not be read, so nobody can say whether two people share one.` }] : []),
    // Nothing is compared for a leaver or an extra run.
    ...(comparedWith === null && runs && !isOtherRun(run)
      ? [{ tone: 'info' as const, text: isThere ? `The payroll of ${formatMonth(before)} is not finished, so nothing is compared with it.` : `There is no payroll of ${formatMonth(before)} to compare with.` }]
      : []),
  ];
}

/** Of a run in review: its payslips are not what a calculation would give now. */
export const NOT_IN_NUMBERS = 'Something changed since the review, and it is not in these numbers.';
/** Beside the yes to a run in review. `mustTick`: what the books show was not ticked yet. */
export function approvalWords({ netTotal, employeeCount, payslips = [], hiddenSinceCount, outOfDate }: Pick<ListedRun, 'netTotal' | 'employeeCount' | 'hiddenSinceCount'> & { payslips?: readonly unknown[]; outOfDate?: boolean }, mustTick = false): string {
  if (netTotal === null || netTotal === undefined) return noTotalText(hiddenSinceCount);
  const words = mustTick ? 'Read above what the books show, and tick it.' : `${people(employeeCount ?? payslips.length)}, ${rupees(netTotal)} net`;
  return outOfDate ? `${words.replace(/\.$/, '')}. ${NOT_IN_NUMBERS}` : words;
}

/** What the yes does in the books. Null: nothing to say. */
export function booksBefore(books: RunBooks | undefined): string | null {
  switch (books?.state) {
    case 'BEFORE_START': return 'Your books start later, so this run makes no entry.';
    case 'NOTHING': return NOTHING_IN_BOOKS;
    case 'WILL_BOOK': return `With your yes the run goes into the books on ${longDayText(books.day)}. Later each payment is an entry of its own: whoever can open the books sees its amount, but no name.`;
    default: return null;
  }
}
/** Whether the entry of an approved run stands there. */
export function booksAfter(books: RunBooks | undefined): string | null {
  switch (books?.state) {
    case 'BOOKED': return `In the books on ${longDayText(books.day)}.`;
    case 'NO_ENTRY': return 'The books do not have this run.';
    case 'NOTHING': return NOTHING_IN_BOOKS;
    default: return null;
  }
}
