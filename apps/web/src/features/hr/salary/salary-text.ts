import type { EsiDecision, EsiKind, OpenCover, PayLine, PfBase, PfDecision, PfKind } from '@/hooks/use-employee-pay';
import { addDays, formatDate, formatMonth, formatRupees } from '../data/dates';
import { percentText, rupees } from '../payroll/payroll-format';
import type { Choice } from '../ui/fields';

/** The limits of the law, only for the sentences here. The server works with its table of the law: change both together. */
export const PF_LIMIT = 25_000;
const ESI_LIMIT_WITH_DISABILITY = 25_000;
const AT_MOST = `at most ${formatRupees(PF_LIMIT)} a month`;

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const PF_WORDS: Record<PfKind, string> = { PF_AND_PENSION: 'in PF and in the pension scheme', PF_ONLY: 'in PF, without pension', OUT: 'not in PF' };
export const ESI_WORDS: Record<EsiKind, string> = { IN: 'in ESI', UNTIL_PERIOD_END: 'in ESI until the end of the half-year', OUT: 'not in ESI' };
export const PF_BASES: Record<PfBase, string> = { CEILING: capital(AT_MOST), FULL_PAY: 'Full pay' };

export const pfText = ({ cover }: { cover: PfKind }) => PF_WORDS[cover];
/** `until` is the last day somebody above the limit is in. */
export const esiText = ({ cover, until }: { cover: EsiKind; until: string | null }) => (until ? `in ESI until ${formatDate(until)}, then out` : ESI_WORDS[cover]);

/** With `until` over and no new decision the person is out. */
export const esiLineText = (line: Pick<EsiDecision, 'state' | 'cover' | 'until'>, today: string) =>
  (line.state === 'CURRENT' && line.until && line.until < today ? `Not in ESI since ${formatDate(addDays(line.until, 1))}.` : `${capital(esiText(line))}.`);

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

const asChoices = <Kind extends string>(words: Record<Kind, string>, bodies: Partial<Record<Kind, string>>): Choice<Kind>[] =>
  (Object.keys(words) as Kind[]).map((value) => ({ value, title: capital(words[value]), body: bodies[value] }));
export const PF_CHOICES = asChoices(PF_WORDS, {});
/** Above the limit it depends on what was before, here or elsewhere. */
export const PF_CHOICES_ABOVE_LIMIT = asChoices(PF_WORDS, { PF_AND_PENSION: 'Was in both before.', PF_ONLY: 'Was in PF, never in the pension scheme.', OUT: 'Was never in PF.' });
export const ESI_CHOICES = asChoices(ESI_WORDS, { UNTIL_PERIOD_END: 'For somebody above the limit who was in ESI in this half-year.' });

export const DISABILITY_HELP = `Only when it matters: with a disability ESI takes somebody with up to ${formatRupees(ESI_LIMIT_WITH_DISABILITY)} a month. Write nothing about the health itself.`;

/** The decision that holds in a month. They come newest first, and the first one holds before its month too. */
export const heldIn = <T extends { month: string }>(covers: readonly T[], month: string): T | undefined => covers.find((cover) => cover.month <= month) ?? covers.at(-1);

/** Whoever was in until a day is out after it. */
export const esiKindIn = ({ cover, until }: Pick<EsiDecision, 'cover' | 'until'>, month: string): EsiKind => (until && until < `${month}-01` ? 'OUT' : cover);

/** What an open month is about. */
export const openText = <Kind>({ month, cover, until }: OpenCover<Kind>, textOf: (proposal: { cover: Kind; until: string | null }) => string) =>
  `From ${formatMonth(month)}: ${cover ? textOf({ cover, until }) : 'please decide'}`;

/** "₹18,000 a month", "₹90 an hour", "40% of Basic pay, ₹7,200 a month" */
export function payText({ unit, amount, payType, percentOf, inRupees }: Pick<PayLine, 'unit' | 'amount' | 'payType' | 'percentOf' | 'inRupees'>): string {
  const per = payType === 'HOURLY' ? 'an hour' : 'a month';
  if (unit === 'AMOUNT') return `${rupees(amount)} ${per}`;
  return `${percentText(amount, percentOf)}${inRupees === null ? '' : `, ${rupees(inRupees)} ${per}`}`;
}
