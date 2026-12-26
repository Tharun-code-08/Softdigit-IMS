import type { Prisma } from '@prisma/client';
import { finishedMonths } from '../finished-months';
import { forMonthOf, heldMonths } from './held';
import { isLastWay, type WhoseMonth } from './whose-month';

/** What decides whose a month is, as it is stored now, in as many queries for 200 people as for one. */
export async function loadWhose(db: Pick<Prisma.TransactionClient, 'payslip' | 'payrollRun'>, companyId: string, month: Date): Promise<(person: { id: string; payHiddenAt: Date | null }) => WhoseMonth> {
  const [held, finished, drafted] = await Promise.all([
    heldMonths(db, companyId, forMonthOf(month)),
    finishedMonths(db, companyId),
    db.payslip.findMany({ where: { companyId, ...forMonthOf(month), run: { type: 'MONTHLY', ownerOnly: true, status: 'DRAFT' } }, select: { employeeId: true } }),
  ]);
  const isHrFinished = finished.some((one) => one.getTime() === month.getTime());
  const inDraft = new Set(drafted.map(({ employeeId }) => employeeId));
  return ({ id, payHiddenAt }) => {
    const isHidden = payHiddenAt !== null;
    return { isHidden, taken: held.get(id)?.[0], isLastWay: isLastWay({ isHidden, inOwnersDraft: inDraft.has(id), isHrFinished }) };
  };
}
