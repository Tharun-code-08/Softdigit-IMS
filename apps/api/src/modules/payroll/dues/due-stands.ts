import type { Prisma } from '@prisma/client';
import { salaryAmounts } from '../books/salary-amounts';
import { loadSlips } from '../books/slips.loader';
import { groupBy } from '../run-staff';
import { totalOf } from './due-amounts';
import { creditedOn, type Earlier, type Kept, piecesOf, type Stands, standsAt } from './due-entry';
import { type Due, dueId, salaryMonthsOf } from './due-kinds';
import type { DueFacts, LoadedDues } from './due-rules';

type Tx = Prisma.TransactionClient;

/** What the approved runs owe for the due at each shop, apart those without an entry: there it was entered by hand. Without the admin charge. */
export async function loadStands(tx: Tx, companyId: string, loaded: LoadedDues, { due, parts }: DueFacts): Promise<Stands> {
  const id = dueId(due);
  // A payslip can bring something to several dues of a kind.
  const everywhere = [...loaded.dues.values()].filter((one) => one.due.kind === due.kind).sort((a, b) => a.due.period.getTime() - b.due.period.getTime())
    .flatMap((one) => [...groupBy(piecesOf(due.kind, one.parts), ({ payslipId }) => payslipId ?? '')].map(([payslipId, own]) => ({ payslipId, id: dueId(one.due), amount: totalOf(own) })));
  const ofSlip = groupBy(everywhere, ({ payslipId }) => payslipId);
  const ids = [...new Set(piecesOf(due.kind, parts).flatMap(({ payslipId }) => payslipId ?? []))];
  const slips = await tx.payslip.findMany({ where: { companyId, id: { in: ids } }, orderBy: { id: 'asc' }, select: { id: true, runId: true, employeeId: true, run: { select: { bookedOn: true } } } });
  const stands: Stands = { booked: [], notBooked: [] };
  for (const [runId, own] of groupBy(slips, (slip) => slip.runId)) {
    const wanted = new Set(own.map((slip) => slip.id));
    const side = own[0].run.bookedOn ? stands.booked : stands.notBooked;
    for (const slip of await loadSlips(tx, { id: runId, companyId }, own.map(({ employeeId }) => employeeId))) {
      if (wanted.has(slip.id)) side.push(...standsAt(creditedOn(due.kind, salaryAmounts(slip)), slip.shopDays, ofSlip.get(slip.id) ?? [], id));
    }
  }
  return stands;
}

/** The payments of a due that count, the oldest first. `but`: not this one. */
export const loadPaid = (tx: Tx, companyId: string, { kind, period }: Pick<Due, 'kind' | 'period'>, but?: string) =>
  tx.hrDuePayment.findMany({ where: { companyId, kind, period, takenBackAt: null, ...(but && { id: { not: but } }) }, orderBy: [{ enteredAt: 'asc' }, { id: 'asc' }] });
export const earlierOf = ({ amount, booksAmounts }: { amount: Prisma.Decimal; booksAmounts: Prisma.JsonValue }): Earlier => ({ amount, kept: booksAmounts as Kept | null });

/** Whether a paid due that stands in the books, or stood there, can hold pay of this person. Rather once too often than never. */
export async function isInPaidDue(db: Tx, companyId: string, employeeId: string): Promise<boolean> {
  const paid = await db.hrDuePayment.findMany({ where: { companyId, booksAccountId: { not: null } }, distinct: ['kind', 'period'], select: { kind: true, period: true } });
  if (!paid.length) return false;
  const months = paid.flatMap(salaryMonthsOf);
  // These two can be of a pay of another month.
  const taxes = (['INCOME_TAX', 'PROFESSIONAL_TAX'] as const).filter((tax) => paid.some(({ kind }) => kind === tax));
  const found = await db.payslip.findFirst({
    where: {
      companyId, employeeId, run: { method: 'FULL' }, lines: { some: {} },
      OR: [...months.map((month) => ({ forYear: month.getUTCFullYear(), forMonth: month.getUTCMonth() + 1 })), { statutory: { some: { month: { in: months } } } }, { lines: { some: { kind: { in: taxes } } } }],
    },
    select: { id: true },
  });
  return found !== null;
}
