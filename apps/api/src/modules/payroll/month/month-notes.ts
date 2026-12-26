import type { HrEsiCoverKind, Prisma } from '@prisma/client';
import { lawOn, type LawRow, TAMIL_NADU } from '../../hr-settings/law-values';
import type { PayMonth } from '../month-pay';
import { monthsInWords } from '../opening/totals-span';
import { monthInWords, monthsLater } from '../pay-months';
import type { PfCover } from '../statutory/contributions';
import { rupees } from '../statutory/covers';
import { taxYearStart } from '../statutory/half-years';
import { type ForOwner, halfYearInWords, type MonthTax } from '../statutory/professional-tax';
import { type MonthLine, sum } from './month-lines';

/** What a run says about a person and other months than its own. */
export type RunPointCode = 'LEFT_OUT' | 'MISSED_MONTH' | 'EMPLOYED_CHANGED' | 'ARREARS_TWICE' | 'TOO_FAR_BACK'
  // Of a leaver or an extra run.
  | 'LEFT_OWED' | 'PAID_ELSEWHERE' | 'LEAVE_PAID_BEFORE';
/** What HR should look at on a payslip that can be calculated. `link`: the page where it is changed. No database here. */
export type Note = {
  code: 'NEGATIVE_NET' | 'OVER_HALF' | 'COVER_CHANGED' | 'INCOME_TAX_LIKELY' | 'NO_PAN' | 'PT_MOVED' | 'PT_OVER_LIMIT' | 'DAY_OFF_BEFORE' | 'NO_SHIFT_DAYS' | 'PT_WITH_OWNER' | RunPointCode; text: string; link: string;
  /** About ESI of the person, a private number, or what HR decided about professional tax: nobody but the Owner and HR may read it. */
  onlyHr: boolean;
  /** About a run of the Owner's or a choice for one: nobody but the Owner reads it, or hears that there is something. */
  onlyOwner?: true;
  /** What everybody else reads in its place. */
  others?: { text: string; link: string };
};
/** What somebody may read of a note. */
export type ShownNote = Omit<Note, 'onlyHr' | 'onlyOwner' | 'others'>;
/** `tellsFacts`: for the Owner or HR. `isOwner`: for whoever may know of the runs of the Owner's. */
export const shownNotes = (notes: readonly Note[], tellsFacts: boolean, isOwner: boolean): ShownNote[] =>
  notes.filter(({ onlyHr, onlyOwner }) => (tellsFacts || !onlyHr) && (isOwner || !onlyOwner)).map(({ onlyHr: _onlyHr, onlyOwner: _onlyOwner, others, ...note }) => ({ ...note, ...(!tellsFacts && others) }));

const amountOf = (lines: readonly MonthLine[]) => sum(lines.map(({ amount }) => amount));

/** `inFull`: those of `taken` that do not ask what is left of the limit. `later`: the tab of the person, while professional tax of this month can be moved there. */
export function deductionNotes(earnings: readonly MonthLine[], taken: readonly MonthLine[], inFull: readonly MonthLine[], limit: Prisma.Decimal, percent: number, link: string, later: string | null): Note[] {
  const notes: Note[] = [];
  const net = amountOf(earnings).minus(amountOf(taken));
  if (net.lt(0)) {
    const text = `${rupees(net.negated())} more is taken than there is pay. Change what is typed for this month.`;
    // Nobody but the Owner and HR can move it.
    notes.push({ code: 'NEGATIVE_NET', ...(later ? { text: `${text} Or take the professional tax in a later month.`, link: later, others: { text, link } } : { text, link }), onlyHr: false });
  }
  const whole = amountOf(inFull);
  if (whole.gt(limit)) {
    const text = `${rupees(whole)} of PF, ESI, tax and court orders are taken in full. That is more than ${percent}% of the pay, so nothing else is taken.`;
    notes.push({ code: 'OVER_HALF', text, link, onlyHr: false });
  }
  return notes;
}

/** Who is really in PF and in ESI: while the company is not registered, nobody is. */
export type Covers = { pf: PfCover; esi: HrEsiCoverKind };

/** What is another one than in the month before. Not until when or why. */
export function coverNotes(before: Covers, now: Covers, link: string): Note[] {
  const change = (what: string, was: boolean, is: boolean) => (was === is ? [] : [is ? `In ${what} from this month on.` : `Not in ${what} any more from this month on.`]);
  const [wasIn, isIn] = [before.pf.cover !== 'OUT', now.pf.cover !== 'OUT'];
  const pension = wasIn && isIn && before.pf.cover !== now.pf.cover ? [now.pf.cover === 'PF_ONLY' ? 'Pension has ended.' : 'In pension from this month on.'] : [];
  const note = (onlyHr: boolean) => (text: string): Note => ({ code: 'COVER_CHANGED', text, link, onlyHr });
  return [...[...change('PF', wasIn, isIn), ...pension].map(note(false)), ...change('ESI', before.esi !== 'OUT', now.esi !== 'OUT').map(note(true))];
}

function ownersText(one: ForOwner): string {
  const { tax: { halfYear, amount } } = one;
  const tax = `professional tax for ${halfYearInWords(halfYear)}`;
  switch (one.about) {
    case 'DRAFT': return `Your own run that takes the ${tax} is a draft, so this run takes none of it. Finish yours, or calculate it again.`;
    case 'REST': return `Your own run took less ${tax} than it is now, and ${rupees(one.amount)} are left. This run takes them only when you choose the amount. Choose what was taken when nothing more is to be taken.`;
    case 'CHOICE': return one.tax.isDue && amount !== null
      ? `No run of yours has taken the ${tax}. This run goes by ${one.tax.chosen ? `your choice of ${rupees(amount)}` : `the rule, ${rupees(amount)}, because you have only moved it`}.`
      : `No run of yours has taken the ${tax}, and nobody is asked about it. Choose the amount, or take your choice back.`;
    case 'EARLIER': return `This run takes ${rupees(one.amount)} of ${tax}, because your own run of a later month took ${rupees(one.byOwner)}. Look whether both are right.`;
    case 'MOVED': return `You moved ${rupees(one.amount)} of ${tax} to ${monthInWords(one.to)}, and this is the last pay. Choose the amount again without a later month to take it now.`;
  }
}

type YearPay = { expected: Prisma.Decimal; hasTyped: boolean; hasPan: boolean };
type TaxLinks = { typed: string; salary: string; form: string };
/** What to look at about the taxes. `expected`: the taxable pay of the tax year. `hasTyped`: an income tax is typed for the month. */
export function taxNotes({ notTaken, moved, forOwner }: MonthTax, { expected, hasTyped, hasPan }: YearPay, law: readonly LawRow[], month: PayMonth, { typed, salary, form }: TaxLinks): Note[] {
  const year = taxYearStart(month.start);
  const notes: Note[] = moved.map(({ tax, amount, to }) => (
    { code: 'PT_MOVED', text: `${rupees(amount)} of professional tax for ${halfYearInWords(tax.halfYear)} was moved to ${monthInWords(to)}, and this is the last pay. Take the choice back to take it now.`, link: salary, onlyHr: true }));
  for (const { tax, amount, yearly } of notTaken) {
    notes.push({ code: 'PT_OVER_LIMIT', text: `${rupees(amount)} of professional tax for ${halfYearInWords(tax.halfYear)} is above the most for one tax year (${rupees(yearly)}) and is not taken.`, link: salary, onlyHr: false });
  }
  for (const one of forOwner) notes.push({ code: 'PT_WITH_OWNER', text: ownersText(one), link: salary, onlyHr: true, onlyOwner: true });
  const free = lawOn(law, 'TAX_FREE_PAY', TAMIL_NADU, month.end)?.yearly;
  const isLikely = free !== undefined && expected.gt(free);
  if (isLikely) {
    const text = `${rupees(expected)} are expected for ${monthsInWords(year, monthsLater(year, 11))}, more than ${rupees(free)}. Income tax is likely: ask your accountant, and type it for the month.`;
    notes.push({ code: 'INCOME_TAX_LIKELY', text, link: typed, onlyHr: false });
  }
  if (!hasPan && (hasTyped || isLikely)) notes.push({ code: 'NO_PAN', text: 'No PAN is saved. Without it more income tax has to be taken.', link: form, onlyHr: true });
  return notes;
}
