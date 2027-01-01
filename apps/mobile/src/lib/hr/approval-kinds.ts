import { HR_APPROVAL_KINDS, type HrApprovalKind } from '@/lib/hr/approval-counts';
import type { HrTab } from '@/lib/hr/approval-line';

/** The parts of HR a company can have switched on or not. Undefined: not known yet. */
export type CompanyParts = Partial<Record<'leave' | 'permission' | 'closesMonths' | 'extra', boolean>>;

const PART_OF: Partial<Record<HrApprovalKind, keyof CompanyParts>> = {
  LEAVE: 'leave', PERMISSION: 'permission', AFTER_LOCK: 'closesMonths', EXTRA_TIME: 'extra', HOLIDAY_WORK: 'extra',
};

const KINDS_OF: Record<HrTab, readonly HrApprovalKind[]> = {
  WAITING: HR_APPROVAL_KINDS,
  MANAGERS: ['CORRECTION', 'LEAVE', 'PERMISSION'],
  // Another way of checking in, or opening the month again, settles these: that is no decision of this page.
  DECIDED: HR_APPROVAL_KINDS.filter((kind) => kind !== 'NOTICE' && kind !== 'AFTER_LOCK'),
};

/** The kinds a company has, in the order of the page. `asked`: the kind of a link counts until it is known. */
export function kindsOf(company: CompanyParts, asked?: string, tab: HrTab = 'WAITING'): HrApprovalKind[] {
  return KINDS_OF[tab].filter((kind) => {
    const part = PART_OF[kind];
    return !part || (company[part] ?? kind === asked);
  });
}

export const TAB_LABEL: Record<HrTab, string> = { WAITING: 'Waiting', MANAGERS: 'With managers', DECIDED: 'Decided' };
const TABS: readonly HrTab[] = ['WAITING', 'MANAGERS', 'DECIDED'];
/** As the address says it, here and on the website. */
export const tabInAddress = (tab: HrTab): string | undefined => (tab === 'WAITING' ? undefined : tab.toLowerCase());

/** Which lists a company has, and which one the address asks for. Without leave managers decide nothing. `leave` undefined: not known yet. */
export function tabsOf(leave: boolean | undefined, address: string | undefined): { tabs: HrTab[]; tab: HrTab } {
  const asked = TABS.find((one) => tabInAddress(one) === address) ?? 'WAITING';
  const tabs = TABS.filter((one) => one !== 'MANAGERS' || (leave ?? asked === 'MANAGERS'));
  return { tabs, tab: tabs.includes(asked) ? asked : 'WAITING' };
}

/** What the page says about lines that only the Owner can decide, and the button that shows only them. */
export function forOwnerWords(count: number, isOwner: boolean): { text: string; button: string } | null {
  if (count < 1) return null;
  const button = count === 1 ? 'Show it' : 'Show them';
  return { text: isOwner ? `For you alone: ${count}` : `${count} of these ${count === 1 ? 'waits' : 'wait'} for the Owner.`, button };
}
