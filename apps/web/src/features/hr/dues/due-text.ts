import type { Due, DueFileKind, DueKind, DueState, ListAsked } from '@/hooks/use-dues';
import { addMonths, formatMonth, monthName } from '../data/dates';
import { people } from '../payroll/payroll-format';
import type { StatusName } from '../ui/status';

export const DUE_KINDS: Record<DueKind, string> = { PF: 'PF', ESI: 'ESI', PROFESSIONAL_TAX: 'Professional tax', WELFARE_FUND: 'Welfare fund', INCOME_TAX: 'Income tax' };
/** "April to September 2026", "October 2026 to March 2027". `month`: the first one. */
export function halfYearText(month: string): string {
  const last = addMonths(month, 5);
  return `${month.slice(0, 4) === last.slice(0, 4) ? monthName(Number(month.slice(5, 7))) : formatMonth(month)} to ${formatMonth(last)}`;
}
export function dueName({ kind, month }: Pick<Due, 'kind' | 'month'>): string {
  switch (kind) {
    case 'PROFESSIONAL_TAX': return `Professional tax for ${halfYearText(month)}`;
    case 'WELFARE_FUND': return `Welfare fund for ${month.slice(0, 4)}`;
    case 'INCOME_TAX': return `Income tax on pay paid in ${formatMonth(month)}`;
    default: return `${kind} for ${formatMonth(month)}`;
  }
}

export type DueList = { name: string; placeId?: string };
/** The lists to type from: of professional tax one for each place, because each has its own office. */
export function listsOf({ kind, lines }: Pick<Due, 'kind' | 'lines'>): DueList[] {
  if (kind === 'WELFARE_FUND' || kind === 'INCOME_TAX') return [{ name: DUE_KINDS[kind] }];
  // A place has a second line for what no pay took. The first one has its plain name when there are both.
  return lines.flatMap(({ name, placeId }, index) => (placeId && lines.findIndex((line) => line.placeId === placeId) === index ? [{ name: name.replace(/, not taken from the pay$/, ''), placeId }] : []));
}
export function listFileName({ kind, month }: Pick<Due, 'kind' | 'month'>, { name, placeId }: DueList, format: ListAsked['format']): string {
  const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${[slug(DUE_KINDS[kind]), placeId && slug(name), month].filter(Boolean).join('-')}.${format}`;
}
export const DUE_STATUS: Record<DueState, StatusName> = { OPEN: 'due-open', PART: 'due-part', PAID: 'run-paid', LATE: 'due-late' };

const FILES: Record<DueFileKind, string> = { MONTH: 'File of the month', ARREARS: 'File of arrears' };
export const fileName = ({ what, ownerOnly }: { what: DueFileKind; ownerOnly: boolean }) => `${FILES[what]}${ownerOnly ? ", the Owner's run" : ''}`;

/** Why the numbers are not the whole amount, or for the Owner, whose are in it too. */
export function ownersNote(count: number, isOwner: boolean): string | null {
  if (!count) return null;
  const who = `${people(count)} ${count === 1 ? 'is' : 'are'} in the Owner's run`;
  return isOwner ? `${who}. They are in these numbers, and nobody else sees them.` : `${who}. They are not in these numbers, and only the Owner enters what was paid.`;
}
