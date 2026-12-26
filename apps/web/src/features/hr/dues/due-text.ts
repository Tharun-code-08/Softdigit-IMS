import type { Due, DueFileKind, DueState } from '@/hooks/use-dues';
import { formatMonth } from '../data/dates';
import { people } from '../payroll/payroll-format';
import type { StatusName } from '../ui/status';

export const dueName = ({ kind, month }: Pick<Due, 'kind' | 'month'>) => `${kind} for ${formatMonth(month)}`;
export const DUE_STATUS: Record<DueState, StatusName> = { OPEN: 'due-open', PART: 'due-part', PAID: 'run-paid', LATE: 'due-late' };

const FILES: Record<DueFileKind, string> = { MONTH: 'File of the month', ARREARS: 'File of arrears' };
export const fileName = ({ what, ownerOnly }: { what: DueFileKind; ownerOnly: boolean }) => `${FILES[what]}${ownerOnly ? ", the Owner's run" : ''}`;

/** Why the numbers are not the whole amount, or for the Owner, whose are in it too. */
export function ownersNote(count: number, isOwner: boolean): string | null {
  if (!count) return null;
  const who = `${people(count)} ${count === 1 ? 'is' : 'are'} in the Owner's run`;
  return isOwner ? `${who}. They are in these numbers, and nobody else sees them.` : `${who}. They are not in these numbers, and only the Owner enters what was paid.`;
}
