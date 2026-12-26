import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { hasMoneyMoved } from '../payments/payment-store';
import { deleteOtherDrafts } from './other-drafts';
import { forAnotherLastDay } from './other-runs';
import { refusalOf } from './refusal';
import { seesOwnersRuns } from './whose-month';

/**
 * Before the last working day of somebody changes or is taken back, with the person locked, so that it never passes a step of the leaver run. A draft
 * that was made for the old day goes. One that is past the draft has to go back first, unless somebody was paid by it: that one stays as it is.
 */
export async function assertLastDayFree(tx: Prisma.TransactionClient, user: RequestUser, { id: employeeId, companyId, name }: { id: string; companyId: string; name: string }): Promise<void> {
  const runs = await tx.payrollRun.findMany({ where: { companyId, type: 'LEAVER', status: { not: 'PAID' }, people: { some: { employeeId } } }, orderBy: { id: 'asc' }, select: { id: true, status: true, ownerOnly: true } });
  if (!runs.length) return;
  const open: typeof runs = [];
  for (const run of runs) if (run.status !== 'APPROVED' || !(await hasMoneyMoved(tx, run.id))) open.push(run);
  const answer = forAnotherLastDay({ name }, open, seesOwnersRuns(user));
  if ('text' in answer) throw refusalOf(answer);
  await deleteOtherDrafts(tx, user, companyId, answer.drafts);
}
