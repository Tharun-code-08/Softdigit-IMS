import { formatDate, formatMonth } from '@/lib/hr/dates';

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
