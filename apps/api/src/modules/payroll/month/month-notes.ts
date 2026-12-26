import type { HrEsiCoverKind, Prisma } from '@prisma/client';
import type { PfCover } from '../statutory/contributions';
import { rupees } from '../statutory/covers';
import { type MonthLine, sum } from './month-lines';

/** What HR should look at on a payslip that can be calculated. `link`: the page where it is changed. No database here. */
export type Note = {
  code: 'NEGATIVE_NET' | 'OVER_HALF' | 'COVER_CHANGED'; text: string; link: string;
  /** About ESI of the person: nobody but the Owner and HR may read it. */
  onlyHr: boolean;
};

const amountOf = (lines: readonly MonthLine[]) => sum(lines.map(({ amount }) => amount));

/** `inFull`: those of `taken` that do not ask what is left of the limit. */
export function deductionNotes(earnings: readonly MonthLine[], taken: readonly MonthLine[], inFull: readonly MonthLine[], limit: Prisma.Decimal, percent: number, link: string): Note[] {
  const notes: Note[] = [];
  const net = amountOf(earnings).minus(amountOf(taken));
  if (net.lt(0)) notes.push({ code: 'NEGATIVE_NET', text: `${rupees(net.negated())} more is taken than there is pay. Change what is typed for this month.`, link, onlyHr: false });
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
