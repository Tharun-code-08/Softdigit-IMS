import { NotFoundException } from '@nestjs/common';
import { type PayrollRun, type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { isOtherType } from './other-runs';
import { seesOwnersRuns } from './whose-month';

const notFound = () => new NotFoundException('Payroll run not found');

/** For everybody but the Owner a run of the Owner's is one that does not exist. */
export const isThereFor = (user: RequestUser, { ownerOnly }: Pick<PayrollRun, 'ownerOnly'>): boolean => !ownerOnly || seesOwnersRuns(user);

/**
 * The run without its payslips, once it is one of the company that this person may know of. Nor does one beside the monthly runs exist for somebody
 * who may see nobody in it. Before every other refusal, or that one would tell of it.
 */
export async function knownRun(db: Pick<Prisma.TransactionClient, 'payrollRun' | 'hrRunPerson'>, user: RequestUser, runId: string): Promise<PayrollRun> {
  const run = await db.payrollRun.findUnique({ where: { id: runId } });
  if (!run || run.companyId !== requireCompanyId(user) || !isThereFor(user, run)) throw notFound();
  if (run.method !== 'FULL' || !isOtherType(run.type) || user.role === RoleName.OWNER) return run;
  if (!(await db.hrRunPerson.findFirst({ where: { runId, employee: { payHiddenAt: null } }, select: { runId: true } }))) throw notFound();
  return run;
}
