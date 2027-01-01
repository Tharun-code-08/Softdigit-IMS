import { paise } from '@/lib/hr/amounts';
import { addMonths, formatDate, formatMonth, longDate } from '@/lib/hr/dates';
import type { OwedEntry, OwedMove } from '@/lib/hr/owed-types';
import type { PaidHow } from '@/lib/hr/pay-types';

/** The words for what somebody owes, from the website's features/hr/payroll/owed/owed-text. */

/** `month`: in which it came up, null for an advance. `part`: of the pay, only with OTHER. */
export type Owed = { kind: 'ADVANCE' | 'OVERPAID' | 'OTHER'; month: string | null; part: string | null; givenOn: string | null };

/** "Advance of 3 Dec 2026", "Overpaid in November 2026", "Damage, left from January 2027" */
export function owedName({ kind, month, part, givenOn }: Owed): string {
  if (kind === 'ADVANCE') return givenOn ? `Advance of ${formatDate(givenOn)}` : 'Advance';
  const inWords = month ? formatMonth(month) : 'an earlier month';
  return kind === 'OVERPAID' ? `Overpaid in ${inWords}` : `${part ?? 'Deduction'}, left from ${inWords}`;
}

export const HOW = { CASH: 'In cash', BANK: 'By bank transfer', UPI: 'By UPI', CHEQUE: 'By cheque' };
/** For HrChoiceField (components/hr/HrFields). */
export const HOW_CHOICES = (Object.keys(HOW) as PaidHow[]).map((value) => ({ value, title: HOW[value] }));
const isHow = (how: string | null): how is PaidHow => how !== null && how in HOW;

/** "the payroll of January 2027" */
export const nameOfRun = ({ ownerOnly, month }: Pick<NonNullable<OwedMove['run']>, 'ownerOnly' | 'month'>) => `${ownerOnly ? 'your own run' : 'the payroll'} of ${formatMonth(month)}`;
/** What happened, without the amount. Nothing here says that a rest is taken: only that it is still open. `isInReview`: of its run. */
export function moveText({ what, day, month, run, how }: OwedMove, isInReview = false): string {
  switch (what) {
    case 'PAID_BACK': return `Paid back${isHow(how) ? `, ${HOW[how].toLowerCase().replace('upi', 'UPI')}` : ''}`;
    case 'GIVEN_UP': return 'Given up';
    case 'MISTAKE': return 'Entered by mistake';
    case 'TAKEN': {
      if (!run) return day ? `Taken on ${longDate(day)}` : 'Taken from the pay';
      const name = nameOfRun(run);
      const ofRun = isInReview ? `In ${name}, which is not approved yet` : `Taken with ${name}`;
      return month && month !== run.month ? `${ofRun}, from the payslip of ${formatMonth(month)}` : ofRun;
    }
  }
}

/** Whether nothing has been taken, paid back or closed. What was taken back does not count. */
export const isUntouched = ({ moves }: Pick<OwedEntry, 'moves'>) => moves.every(({ takenBack }) => takenBack !== null);
export const isStillOpen = ({ left }: Pick<OwedEntry, 'left'>) => paise(left) > 0;

/** How many months a plan needs, or null while an amount is missing. */
export function cutsOf(amount: string, monthlyCut: string): number | null {
  const [whole, cut] = [paise(amount), paise(monthlyCut)];
  return whole > 0 && cut > 0 ? Math.ceil(whole / cut) : null;
}
/** "6 cuts, January 2027 to June 2027", when each fits into the pay. */
export const planText = (cuts: number, firstCut: string): string =>
  cuts === 1 ? `1 cut, ${formatMonth(firstCut)}` : `${cuts} cuts, ${formatMonth(firstCut)} to ${formatMonth(addMonths(firstCut, cuts - 1))}`;
