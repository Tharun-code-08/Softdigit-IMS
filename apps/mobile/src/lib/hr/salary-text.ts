import { addDays, formatDate, formatMonth } from '@/lib/hr/dates';
import { halfYearText } from '@/lib/hr/due-text';
import type { EsiDecision, EsiKind, OpenCover, PfBase, PfDecision, PfKind } from '@/lib/hr/pay-types';
import { percentText, rupees } from '@/lib/hr/payroll-format';

/** Whether somebody is in PF and in ESI, what both sides pay on, and what a pay line says. The website's features/hr/salary/salary-text. */

/** In words, because the amount is in the server's table of the law and changes there. */
const AT_MOST = 'at most the PF limit';

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const PF_WORDS: Record<PfKind, string> = { PF_AND_PENSION: 'in PF and in the pension scheme', PF_ONLY: 'in PF, without pension', OUT: 'not in PF' };
export const ESI_WORDS: Record<EsiKind, string> = { IN: 'in ESI', UNTIL_PERIOD_END: 'in ESI until the end of the half-year', OUT: 'not in ESI' };
export const PF_BASES: Record<PfBase, string> = { CEILING: capital(AT_MOST), FULL_PAY: 'Full pay' };

export const pfText = ({ cover }: { cover: PfKind }) => PF_WORDS[cover];
/** `until` is the last day somebody above the limit is in. */
export const esiText = ({ cover, until }: { cover: EsiKind; until: string | null }) => (until ? `in ESI until ${formatDate(until)}, then out` : ESI_WORDS[cover]);
/** With `until` over and no new decision the person is out. */
export const esiLineText = (line: Pick<EsiDecision, 'state' | 'cover' | 'until'>, today: string) =>
  line.state === 'CURRENT' && line.until && line.until < today ? `Not in ESI since ${formatDate(addDays(line.until, 1))}.` : `${capital(esiText(line))}.`;

export function pfLineText({ cover, employeeOn, employerOn }: Pick<PfDecision, 'cover' | 'employeeOn' | 'employerOn'>): string {
  const isIn = `${capital(PF_WORDS[cover])}.`;
  if (cover === 'OUT') return isIn;
  if (employerOn === 'FULL_PAY') return `${isIn} Both sides pay on full pay.`;
  return `${isIn} ${employeeOn === 'FULL_PAY' ? `The employee pays on full pay, the company on ${AT_MOST}.` : `Both sides pay on ${AT_MOST}.`}`;
}

/** What both sides pay on, as one choice: the company is on full pay only when the employee is. */
export const PF_SIDES = [
  { value: 'CEILING CEILING', label: `Both sides on ${AT_MOST}` },
  { value: 'FULL_PAY CEILING', label: `The employee on full pay, the company on ${AT_MOST}` },
  { value: 'FULL_PAY FULL_PAY', label: 'Both sides on full pay' },
];

/** For HrChoiceField (components/hr/HrFields). */
type Choice<Kind extends string> = { value: Kind; title: string; body?: string };
const asChoices = <Kind extends string>(words: Record<Kind, string>, bodies: Partial<Record<Kind, string>>): Choice<Kind>[] =>
  (Object.keys(words) as Kind[]).map((value) => ({ value, title: capital(words[value]), body: bodies[value] }));
export const PF_CHOICES = asChoices(PF_WORDS, {});
/** For the question that is about before, here or elsewhere. */
export const PF_CHOICES_ASKING_BEFORE = asChoices(PF_WORDS, { PF_AND_PENSION: 'Was in both before.', PF_ONLY: 'Was in PF, never in the pension scheme.', OUT: 'Was never in PF.' });
export const ESI_CHOICES = asChoices(ESI_WORDS, { UNTIL_PERIOD_END: 'For somebody above the limit who was in ESI in this half-year.' });

/** "October 2026 to March 2027", from its first day. The website calls it halfYearText here too; that of lib/hr/due-text takes the first month. */
export const halfYearOf = (firstDay: string) => halfYearText(firstDay.slice(0, 7));

export const DISABILITY_HELP = 'Only when it matters: with a disability the higher ESI limit counts. Write nothing about the health itself.';
/** About ESI, for everybody else and the same for each person. */
export const ESI_NOT_TOLD = 'Only the Owner and HR see this.';

/** The decision that holds in a month. They come newest first, and the first one holds before its month too. */
export const heldIn = <T extends { month: string }>(covers: readonly T[], month: string): T | undefined => covers.find((cover) => cover.month <= month) ?? covers[covers.length - 1];
/** Whoever was in until a day is out after it. */
export const esiKindIn = ({ cover, until }: Pick<EsiDecision, 'cover' | 'until'>, month: string): EsiKind => (until && until < `${month}-01` ? 'OUT' : cover);

/** What an open month is about. */
export const openText = <Kind>({ month, cover, until }: OpenCover<Kind>, textOf: (proposal: { cover: Kind; until: string | null }) => string) =>
  `From ${formatMonth(month)}: ${cover ? textOf({ cover, until }) : 'please decide'}`;

/** What one pay line has to say. `percentOf`: the name of the part that it is a percentage of. `inRupees`: what that comes to, null when the other part is not paid then. */
type PaidLine = { unit: 'AMOUNT' | 'PERCENT'; amount: string; payType: 'MONTHLY' | 'HOURLY'; percentOf: string | null; inRupees: string | null; state: 'CURRENT' | 'UPCOMING' | 'ENDED' };
/** "₹18,000 a month", "₹90 an hour", "40% of Basic pay, ₹7,200 a month" */
export function payText({ unit, amount, payType, percentOf, inRupees, state }: PaidLine): string {
  const per = payType === 'HOURLY' ? 'an hour' : 'a month';
  if (unit === 'AMOUNT') return `${rupees(amount)} ${per}`;
  const percent = percentText(amount, percentOf);
  if (inRupees !== null) return `${percent}, ${rupees(inRupees)} ${per}`;
  return state === 'ENDED' ? percent : `${percent}, not paid while ${percentOf} is not paid`;
}
