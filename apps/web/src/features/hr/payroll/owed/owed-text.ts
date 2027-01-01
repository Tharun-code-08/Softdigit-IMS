import type { Owed, OwedMove, PaidBackHow } from '@/hooks/use-advances';
import { addMonths, formatDate, formatMonth, longDate } from '../../data/dates';
import type { Choice } from '../../ui/fields';
import { rupees } from '../payroll-format';

/** The words for what somebody owes. Every amount is the server's. Nothing here says that a rest is taken: only that it is still open. */

export const paise = (amount: string | number) => Math.round(Number(amount) * 100);

/** "Advance of 3 Dec 2026", "Overpaid in November 2026", "Damage, left from January 2027" */
export function owedName({ kind, month, part, givenOn }: Pick<Owed, 'kind' | 'month' | 'part' | 'givenOn'>): string {
  if (kind === 'ADVANCE') return givenOn ? `Advance of ${formatDate(givenOn)}` : 'Advance';
  const inWords = month ? formatMonth(month) : 'an earlier month';
  return kind === 'OVERPAID' ? `Overpaid in ${inWords}` : `${part ?? 'Deduction'}, left from ${inWords}`;
}

export const HOW: Record<PaidBackHow, string> = { CASH: 'In cash', BANK: 'By bank transfer', UPI: 'By UPI', CHEQUE: 'By cheque' };
export const HOW_CHOICES: Choice<PaidBackHow>[] = (Object.keys(HOW) as PaidBackHow[]).map((value) => ({ value, title: HOW[value] }));

/** "the payroll of January 2027" */
const nameOfRun = ({ ownerOnly, month }: NonNullable<OwedMove['run']>) => `${ownerOnly ? 'your own run' : 'the payroll'} of ${formatMonth(month)}`;

/** What happened, without the amount. */
export function moveText({ what, day, month, run, how }: OwedMove): string {
  switch (what) {
    case 'PAID_BACK': return `Paid back${how && how in HOW ? `, ${HOW[how as PaidBackHow].toLowerCase().replace('upi', 'UPI')}` : ''}`;
    case 'GIVEN_UP': return 'Given up';
    case 'MISTAKE': return 'Entered by mistake';
    case 'TAKEN': {
      if (!run) return day ? `Taken on ${longDate(day)}` : 'Taken from the pay';
      const ofRun = run.isApproved === false ? `In ${nameOfRun(run)}, which is not approved yet` : `Taken with ${nameOfRun(run)}`;
      return month && month !== run.month ? `${ofRun}, from the payslip of ${formatMonth(month)}` : ofRun;
    }
  }
}

/** What comes first while a run in review cuts something of it: that counts as taken, so what can be done here cannot put all of it right. Null: no run does. */
export function inReviewText({ kind, moves }: Pick<Owed, 'kind' | 'moves'>): string | null {
  const waiting = moves.filter(({ what, run }) => what === 'TAKEN' && run?.isApproved === false);
  const names = [...new Set(waiting.flatMap(({ run }) => (run ? [nameOfRun(run)] : [])))];
  if (names.length === 0) return null;
  const isNothingElse = moves.every((move) => move.takenBack !== null || waiting.includes(move));
  const isOne = names.length === 1;
  return [
    `${rupees(waiting.reduce((sum, { amount }) => sum + paise(amount), 0) / 100)} of this is cut by ${names.join(' and ')}, which ${isOne ? 'is' : 'are'} not approved yet.`,
    `${kind === 'ADVANCE' && isNothingElse ? 'Was it entered by mistake, or is all of it paid back?' : 'Is all of it paid back?'} Then send ${isOne ? 'that run' : 'those runs'} back to draft first.`,
  ].join(' ');
}

/** Whether nothing has been taken, paid back or closed. What was taken back does not count. */
export const isUntouched = ({ moves }: Pick<Owed, 'moves'>) => moves.every(({ takenBack }) => takenBack !== null);
export const isOpen = ({ left }: Pick<Owed, 'left'>) => Number(left) > 0;

/** How many months a plan needs, or null while an amount is missing. */
export function cutsOf(amount: string, monthlyCut: string): number | null {
  const [whole, cut] = [paise(amount), paise(monthlyCut)];
  return whole > 0 && cut > 0 ? Math.ceil(whole / cut) : null;
}

/** "6 cuts, January 2027 to June 2027", when each fits into the pay. */
export function planText(cuts: number, firstCut: string): string {
  if (cuts === 1) return `1 cut, ${formatMonth(firstCut)}`;
  return `${cuts} cuts, ${formatMonth(firstCut)} to ${formatMonth(addMonths(firstCut, cuts - 1))}`;
}
