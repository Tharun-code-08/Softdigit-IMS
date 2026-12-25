import { type HrPayInputKind, Prisma } from '@prisma/client';
import { payMonth } from '../month-pay';
import { type PricedEntry, pricedLines } from '../pay-amounts';
import { parseDay } from '../pay-lines';
import type { MonthPart } from './month-lines';
import type { MonthPerson } from './person-month';
import type { MonthInput } from './typed-inputs';

/** Parts, people and typed inputs for the specs of a month. The pay itself comes from `entry` in pay-entries.testing.ts. */
const part = (id: string, name: string, kind: MonthPart['kind'], more: Partial<MonthPart> = {}): MonthPart =>
  ({ id, name, kind, type: 'EARNING', wageGroup: 'FULL', percentOfId: null, reducedForUnpaid: true, ...more });
const DEDUCTION = { type: 'DEDUCTION', wageGroup: null } as const;

export const PARTS: ReadonlyMap<string, MonthPart> = new Map([
  part('basic', 'Basic pay', 'BASIC'),
  part('rent', 'House rent', 'HOUSE_RENT', { percentOfId: 'basic' }),
  part('house', 'Housing', 'HOUSE_RENT'),
  part('travel', 'Travel', 'TRAVEL'),
  part('phone', 'Phone', 'TRAVEL', { reducedForUnpaid: false }),
  part('bills', 'Bills', 'BILL_REFUND', { wageGroup: 'NEVER' }),
  part('bonus', 'Festival bonus', 'BONUS'),
  part('special', 'Special pay', null, { wageGroup: null }),
  part('union', 'Union fee', 'UNION', DEDUCTION),
  part('damage', 'Damage', 'DAMAGE', DEDUCTION),
  part('pf', 'PF', 'OLD_STATUTORY', DEDUCTION),
].map((one) => [one.id, one]));

export const november = payMonth(2026, 11);
export const december = payMonth(2026, 12);
export const january = payMonth(2027, 1);

let typed = 0;
function input(kind: HrPayInputKind, more: Partial<MonthInput>): MonthInput {
  typed += 1;
  return { id: `input ${typed}`, kind, componentId: null, amount: null, number: null, enteredAt: new Date(parseDay('2026-11-01').getTime() + typed), ...more };
}
/** Something typed for the month: a number of days or hours, or an amount, with the part it belongs to. */
export const numberOf = (kind: HrPayInputKind, number: number | string): MonthInput => input(kind, { number: new Prisma.Decimal(number) });
export const amountOf = (kind: HrPayInputKind, amount: number | string, componentId: string | null = null): MonthInput => input(kind, { amount: new Prisma.Decimal(amount), componentId });

/** Asha, who has worked here for years, with this pay and these inputs. */
export const personWith = (entries: PricedEntry[], inputs: MonthInput[] = [], more: Partial<MonthPerson> = {}): MonthPerson => ({
  id: 'asha', name: 'Asha Rao', employeeCode: 'E-1', payType: 'MONTHLY', status: 'ACTIVE', isActive: true, joiningDate: parseDay('2024-03-04'), exitDate: null,
  notPaidFrom: null, jobLines: [{ validFrom: null, legalGroup: null }], lines: pricedLines(entries), inputs, ...more,
});
