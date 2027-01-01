import type { HrApprovalCounts, HrApprovalKind } from '@/lib/hr/approval-counts';
import { forOwnerWords } from '@/lib/hr/approval-kinds';
import { KIND } from '@/lib/hr/approval-text';
import { stampText } from '@/lib/hr/clock';
import { formatDate, formatMonth } from '@/lib/hr/dates';
import { groupName, type Group } from '@/lib/hr/day-text';
import { lateText } from '@/lib/hr/home-text';
import type { HomeRun, HrHome, HrToday, NoHome, OwnerHome, RunSince, ShopToday, TodayCounts } from '@/lib/hr/home-types';
import { isOtherRun, people, runPath, titleOfRun } from '@/lib/hr/payroll-format';
import { statusWord, type StatusName } from '@/lib/hr/status-words';

/** What stands in the cards of HR home, from the website's features/hr/home. Every address is one of the website (lib/hr/hr-links). */
export type HomeRow = {
  title: string;
  text?: string;
  count?: number;
  status?: StatusName;
  /** Left out: there is no page with these lines. */
  to?: string;
  /** Its number is part of the one in the row above. */
  isPart?: boolean;
};

const APPROVALS = '/hr/approvals';
/** Approvals with nothing but what the Owner alone can decide. */
const FOR_OWNER = `${APPROVALS}?for=owner`;

/** The home there is to show. Null also for somebody who only reads pay: what the server sends them stands on the pages of payroll. */
export const homeOf = (answer: HrHome | NoHome | undefined): HrHome | null => (typeof answer === 'object' && answer.people ? answer : null);

/** What waits for HR, with the numbers of Approvals. Nothing when nothing waits. */
export function toDoRows({ total, kinds, forOwner }: HrApprovalCounts, isOwner: boolean): HomeRow[] {
  if (total === 0) return [];
  const of = (kind: HrApprovalKind) => kinds[kind] ?? 0;
  const row = (title: string, kind: HrApprovalKind): HomeRow => ({ title, count: of(kind), to: `${APPROVALS}?kind=${kind}` });
  const onlySome = (title: string, kind: HrApprovalKind) => (of(kind) > 0 ? [row(title, kind)] : []);
  const ownersPart = isOwner ? null : forOwnerWords(forOwner, false);
  return [
    row('Requests waiting for you', 'CORRECTION'),
    ...onlySome('Requests for leave', 'LEAVE'),
    ...onlySome('Requests for permission', 'PERMISSION'),
    row('Check-ins to look at', 'CHECK_IN'),
    { title: 'Days not complete', count: of('CHECK_OUT') + of('DAY') },
    // Approvals has these days under two kinds.
    ...(['CHECK_OUT', 'DAY'] as const).flatMap((kind) => onlySome(KIND[kind].many, kind).map((one) => ({ ...one, isPart: true }))),
    ...onlySome('Extra time to confirm', 'EXTRA_TIME'),
    ...onlySome('Work on holidays: a choice to enter', 'HOLIDAY_WORK'),
    ...onlySome('Changed after the month was closed', 'AFTER_LOCK'),
    row('New phones', 'NEW_PHONE'),
    ...onlySome('Do not agree to the privacy notice, and check in by phone', 'NOTICE'),
    ...(ownersPart ? [{ title: ownersPart.text, to: FOR_OWNER }] : []),
  ];
}

export const RUN_STATUS: Record<HomeRun['status'], StatusName> = { DRAFT: 'run-draft', REVIEW: 'run-review', APPROVED: 'run-approved', PAID: 'run-paid' };

/** A month can have the run of HR, the Owner's own, and leaver and extra runs. */
const ofRun = (run: RunSince): Pick<HomeRow, 'title' | 'to'> => ({
  title: isOtherRun(run) ? titleOfRun(run) : `${run.ownerOnly ? 'Your own payroll' : 'Payroll'} of ${formatMonth(run.month)}`,
  to: runPath(run),
});
export const lateRows = ({ late }: Pick<OwnerHome, 'late'>): HomeRow[] => late.map((run) => ({ ...ofRun(run), text: lateText(run), status: 'run-approved' }));

/**
 * What only the Owner can do. `approvals`: undefined until it is known, and zeros without attendance. `payChanges`: how many
 * changes of pay and accounts wait, null without the new payroll, undefined until it is known.
 */
export function needsYou({ needsYou: runs, leaverLogins }: Pick<OwnerHome, 'needsYou' | 'leaverLogins'>, approvals: Pick<HrApprovalCounts, 'total' | 'forOwner'> | undefined, payChanges: number | null | undefined): { rows: HomeRow[]; isNothing: boolean } {
  const { total = 0, forOwner = 0 } = approvals ?? {};
  const rows: HomeRow[] = [
    ...runs.map((run): HomeRow => ({ ...ofRun(run), text: run.since ? `Waits for your yes since ${stampText(run.since)}` : 'Waits for your yes', status: 'run-review' })),
    ...(payChanges ? [{ title: `Changes of pay and accounts: ${payChanges}`, text: 'They count only once you say yes', to: '/hr/payroll/changes' }] : []),
    ...(forOwner > 0 ? [{ title: `Approvals for you alone: ${forOwner}`, text: 'About somebody who works for HR, or a login that only you can approve', to: FOR_OWNER }] : []),
    ...(forOwner === 0 && total > 0 ? [{ title: `Approvals: ${total}`, text: 'You can decide them, and so can whoever works for HR', to: APPROVALS }] : []),
    ...(leaverLogins ? [{ title: 'Logins of leavers', text: leaverLogins.text, to: leaverLogins.to }] : []),
  ];
  // Nobody is told that nothing waits before all of it is known.
  return { rows, isNothing: rows.length === 0 && approvals !== undefined && payChanges !== undefined };
}

/** Since the last approval. Without a kind it has every change: a salary is changed in the pay lines and in the staff record, which are two kinds. */
export const historyPath = ({ day }: OwnerHome['since'], kind?: 'employee' | 'setup') => `/hr/history?${kind ? `kind=${kind}&` : ''}from=${day}`;

/** "HRA, last day 31 Dec 2026. And 20 more" */
export function endedText({ count, parts }: OwnerHome['look']['endedParts']): string {
  const more = count - parts.length;
  return [...parts.map(({ part, lastDay }) => `${part}, last day ${formatDate(lastDay)}`), ...(more > 0 ? [`And ${more} more`] : [])].join('. ');
}
export const lookCount = ({ added, left, bank, pay, endedParts, sameNumber }: OwnerHome['look']) => [added, left, bank, pay, endedParts, sameNumber].reduce((sum, { count }) => sum + count, 0);

/** The numbers that add up to everybody, with the group of the attendance page behind each. */
const NUMBERS = [
  ['in', 'in'], ['notIn', 'out'], ['onLeave', 'leave'], ['startsLater', 'later'], ['off', 'off'], ['noShift', 'no-shift'], ['hrMarks', 'hr-marks'],
] as const satisfies readonly (readonly [keyof TodayCounts, Group])[];
/** Leave that nobody can have yet is not a zero. */
const numbersOf = (counts: TodayCounts) => NUMBERS.filter(([key]) => counts[key] !== null);
/** The people of a group, on the attendance page of the website. */
export const groupPath = (date: string, group: Group, shopId?: string) => `/hr/attendance?date=${date}${shopId ? `&shop=${shopId}` : ''}&show=${group}`;

export type TodayTile = { group: Group; label: string; count: number; caption: string };
export function todayTiles({ counts }: Pick<HrToday, 'counts'>): TodayTile[] {
  return numbersOf(counts).map(([key, group]) => {
    const count = counts[key] ?? 0;
    return { group, label: groupName(group), count, caption: key === 'in' && counts.late > 0 ? `${counts.late} of them late` : people(count).replace(/^\d+ /, '') };
  });
}
export const everybodyToday = ({ counts, notStarted }: Pick<HrToday, 'counts' | 'notStarted'>) => numbersOf(counts).reduce((sum, [key]) => sum + (counts[key] ?? 0), notStarted);

export const shopName = ({ shop }: Pick<ShopToday, 'shop'>) => shop?.name ?? 'No shop';
/** "19 in, 4 late, 3 not in" */
export const shopText = ({ in: isIn, late, notIn }: TodayCounts) => [`${isIn} in`, late > 0 && `${late} late`, `${notIn} not in`].filter(Boolean).join(', ');
/** Every number of one shop. `counts`: those of everybody, which say whether there can be leave. */
export function shopRows(shop: ShopToday, { date, counts }: Pick<HrToday, 'date' | 'counts'>): HomeRow[] {
  const row = (key: keyof TodayCounts, group: Group): HomeRow => ({ title: groupName(group), count: shop[key] ?? 0, ...(shop[key] ? { to: groupPath(date, group, shop.shop?.id ?? 'none') } : {}) });
  return numbersOf(counts).flatMap(([key, group]) => (key === 'in' ? [row(key, group), { ...row('late', 'late'), isPart: true }] : [row(key, group)]));
}

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
/** What a card says while it is folded. */
export const SUMMARY = {
  run: (run: HomeRun | null) => (run ? `${formatMonth(run.month)}, ${statusWord(RUN_STATUS[run.status]).toLowerCase()}` : 'No run yet'),
  late: (runs: number) => counted(runs, 'run is not paid yet', 'runs are not paid yet'),
  look: (count: number) => (count ? `${count} to look at` : 'Nothing new'),
  hrChanged: (count: number) => (count ? counted(count, 'change', 'changes') : 'Nothing was changed'),
  people: (working: number) => `${counted(working, 'works', 'work')} here today`,
  phoneApp: (joined: number) => `${counted(joined, 'has', 'have')} joined`,
  documents: (ending: number) => (ending ? `${counted(ending, 'is over or ends', 'are over or end')} soon` : 'None ends soon'),
  notice: (open: number) => (open ? `${open} to look at` : 'Nothing is open'),
  lastPays: people,
  debts: (count: number) => `${count} open`,
  payslips: (runs: number) => counted(runs, 'run', 'runs'),
  notReady: (missing: number) => (missing ? `${missing} missing` : 'Everybody is ready'),
};
