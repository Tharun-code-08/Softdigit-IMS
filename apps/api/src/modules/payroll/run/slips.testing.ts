import type { PayMonth } from '../month-pay';
import type { MonthLine } from '../month/month-lines';
import { COMPANY, deduction, earning, january, november, personWith } from '../month/month.testing';
import { type MonthPerson, personMonth } from '../month/person-month';
import { entry } from '../pay-entries.testing';

/** Payslips for the specs of a run. */

export const basic = (amount = 18_000, from = '2026-01-01') => entry('basic', amount, from);
export const HOURLY = { payType: 'HOURLY' } as const;

/** The lines of a payslip as they are calculated, in a company that is registered for neither PF nor ESI. */
export function slipOf(person: MonthPerson, month: PayMonth = november): MonthLine[] {
  const result = personMonth(person, COMPANY, month);
  if (!result || 'problem' in result) throw new Error(`No payslip: ${JSON.stringify(result)}`);
  return result.lines;
}

/** December by the payroll of before, where PF was a typed part: 16,200. January: 9,000. */
export const OLD_DECEMBER = [
  { ...earning(18_000), kind: null, componentId: 'basic', name: 'Basic pay' },
  { ...deduction('PF', 1_800), kind: null, componentId: 'pf', name: 'PF' },
];
/** `tax`, `esi`: the two smallest of its deductions. */
export const januaryWith = (tax: number, esi: number) => [
  ...slipOf(personWith([basic()]), january), deduction('PF', 2_160), deduction('ESI', esi),
  deduction('PROFESSIONAL_TAX', tax, { name: 'Professional tax' }), deduction('DAMAGE', 5_455, { componentId: 'damage', name: 'Damage' }),
];
export const JANUARY = januaryWith(1_250, 135);
