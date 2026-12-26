import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** A moment after every line of the history about a run that others read: from it on they are told no total that somebody hidden is in. */
export async function hiddenSince(tx: Tx, companyId: string): Promise<Date> {
  const { _max } = await tx.hrHistory.aggregate({ where: { companyId, ownerOnly: false, OR: [{ runId: { not: null } }, { action: { startsWith: 'PAY_DUE_' } }] }, _max: { createdAt: true } });
  return new Date(Math.max(Date.now(), (_max.createdAt?.getTime() ?? 0) + 1));
}

/** For payslips of hidden people that go: then only the date says that the totals from before held them. */
export async function hideOldTotals(tx: Tx, companyId: string, payslips: readonly { employeeId: string }[]): Promise<void> {
  if (!payslips.length) return;
  await tx.employee.updateMany({ where: { companyId, id: { in: payslips.map(({ employeeId }) => employeeId) } }, data: { payHiddenAt: await hiddenSince(tx, companyId) } });
}
