import { NotFoundException } from '@nestjs/common';
import { type PayrollRun, type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { runsNotThere } from '../seen-pay';
import { isOtherType } from './other-runs';
import { seesOwnersRuns } from './whose-month';

const notFound = () => new NotFoundException('Payroll run not found');

/** For everybody but the Owner a run of the Owner's is one that does not exist. */
export const isThereFor = (user: RequestUser, { ownerOnly }: Pick<PayrollRun, 'ownerOnly'>): boolean => !ownerOnly || seesOwnersRuns(user);

/**
 * The run without its payslips, once it is one of the company that this person may know of. Nor does one of the new payroll exist for somebody who
 * may see nobody in it. Before every other refusal, or that one would tell of it.
 */
export async function knownRun(db: Pick<Prisma.TransactionClient, 'payrollRun' | 'hrRunPerson' | 'payslip'>, user: RequestUser, runId: string): Promise<PayrollRun> {
  const run = await db.payrollRun.findUnique({ where: { id: runId } });
  if (!run || run.companyId !== requireCompanyId(user) || !isThereFor(user, run)) throw notFound();
  if (run.method !== 'FULL' || user.role === RoleName.OWNER) return run;
  if ((await runsNotThere(db, user, { id: runId })).size) throw notFound();
  // Of one that nobody has calculated yet its people say it.
  if (!isOtherType(run.type)) return run;
  if (!(await db.hrRunPerson.findFirst({ where: { runId, employee: { payHiddenAt: null } }, select: { runId: true } }))) throw notFound();
  return run;
}
