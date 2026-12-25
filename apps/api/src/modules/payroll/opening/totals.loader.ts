import type { Prisma } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import type { RequestUser } from '../../../common/types/request-user';
import { byName } from '../../hr-setup-list/setup-facts';
import { belongsInTotals } from './totals-check';

type Db = Pick<Prisma.TransactionClient, 'employee'>;

/** Everybody in the company, or one person, with what decides about their opening totals, by name. */
export async function loadTotalsPeople(db: Db, companyId: string, employeeId?: string) {
  const employees = await db.employee.findMany({
    where: { companyId, ...(employeeId && { id: employeeId }) },
    select: {
      id: true, name: true, employeeCode: true, userId: true, payHiddenAt: true, status: true, isActive: true, joiningDate: true, exitDate: true,
      statutory: { select: { notPaidFrom: true, ptFreeReason: true } }, openingTotals: true,
    },
  });
  return employees.map(({ statutory, openingTotals, ...person }) => ({
    ...person, notPaidFrom: statutory?.notPaidFrom ?? null, taxFree: !!statutory?.ptFreeReason, saved: openingTotals,
  })).sort(byName);
}
export type TotalsStaff = Awaited<ReturnType<typeof loadTotalsPeople>>[number];

export const totalsFor = ({ saved }: Pick<TotalsStaff, 'saved'>, firstMonth: Date) => (saved?.firstMonth.getTime() === firstMonth.getTime() ? saved : null);

/** Who has no opening totals for a first month and needs them, by name, with the mark for hidden pay. */
export async function loadWithoutTotals(db: Db, companyId: string, firstMonth: Date): Promise<TotalsStaff[]> {
  const people = await loadTotalsPeople(db, companyId);
  return people.filter((person) => belongsInTotals(person, firstMonth) && !totalsFor(person, firstMonth));
}
