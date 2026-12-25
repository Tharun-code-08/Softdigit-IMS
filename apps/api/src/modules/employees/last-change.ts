import type { Prisma } from '@prisma/client';
import { ACCOUNT_ACTIONS } from './hr-history';

/** Who changed the person last, on the form or by another bank account, and when. What the clock changed has a reason. */
export async function lastChange(tx: Pick<Prisma.TransactionClient, 'hrHistory'>, { companyId, employeeId }: { companyId: string; employeeId: string }) {
  const last = await tx.hrHistory.findFirst({
    where: { companyId, employeeId, action: { in: ['EMPLOYEE_CHANGED', ...ACCOUNT_ACTIONS] }, reason: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { actorId: true, createdAt: true },
  });
  return { changedById: last?.actorId ?? null, changedAt: last?.createdAt ?? new Date() };
}
