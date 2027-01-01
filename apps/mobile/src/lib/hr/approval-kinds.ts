import { HR_APPROVAL_KINDS, type HrApprovalKind } from '@/lib/hr/approval-counts';

/** The parts of HR a company can have switched on or not. Undefined: not known yet. */
export type CompanyParts = Partial<Record<'leave' | 'permission' | 'closesMonths' | 'extra', boolean>>;

const PART_OF: Partial<Record<HrApprovalKind, keyof CompanyParts>> = {
  LEAVE: 'leave', PERMISSION: 'permission', AFTER_LOCK: 'closesMonths', EXTRA_TIME: 'extra', HOLIDAY_WORK: 'extra',
};

/** The kinds a company has, in the order of the page. `asked`: the kind of a link counts until it is known. */
export function kindsOf(company: CompanyParts, asked?: string): HrApprovalKind[] {
  return HR_APPROVAL_KINDS.filter((kind) => {
    const part = PART_OF[kind];
    return !part || (company[part] ?? kind === asked);
  });
}

/** What the page says about lines that only the Owner can decide, and the button that shows only them. */
export function forOwnerWords(count: number, isOwner: boolean): { text: string; button: string } | null {
  if (count < 1) return null;
  const button = count === 1 ? 'Show it' : 'Show them';
  return { text: isOwner ? `For you alone: ${count}` : `${count} of these ${count === 1 ? 'waits' : 'wait'} for the Owner.`, button };
}
