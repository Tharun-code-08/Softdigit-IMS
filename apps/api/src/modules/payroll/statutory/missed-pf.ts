import { Prisma } from '@prisma/client';
import type { LawRow } from '../../hr-settings/law-values';
import { monthOf } from '../month-pay';
import { type Pf, type PfAmounts, pfOf } from './contributions';
import { pfIn, type PfLine } from './covers';

/** What the finished payslips of a person for a month hold together: the wages that counted, and the PF for it that was taken since. */
export type FinishedPay = { month: Date; wages: Prisma.Decimal; pf: PfAmounts };

/**
 * PF that a finished month lacks by the cover that holds for it now. Null when nothing is missing of the share of the employee, and
 * when the company was not registered by `lastDay`, the last day of the person in that month: the first cover holds for the months
 * before it too, so it does not say that. Nobody has to pay on more than the ceiling, so what is above it was not missed.
 */
export function missedPf({ month, wages, pf: taken }: FinishedPay, covers: readonly PfLine[], pfSince: Date | null, lastDay: Date, law: readonly LawRow[]): Pf | null {
  const cover = pfSince && pfSince <= lastDay ? pfIn(covers, month) : null;
  const due = cover && pfOf(wages, { cover: cover.cover, employeeOn: 'CEILING', employerOn: 'CEILING' }, law, monthOf(month).end);
  if (!due) return null;
  const missing = (side: keyof PfAmounts) => Prisma.Decimal.max(0, due[side].minus(taken[side]));
  const employee = missing('employee');
  return employee.isZero() ? null : { ...due, employee, pension: missing('pension'), employer: missing('employer'), insurance: missing('insurance') };
}
