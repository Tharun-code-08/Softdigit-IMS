import type { PayrollRun, Prisma } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';

type Tx = Prisma.TransactionClient;

/**
 * The order of the locks of a run, for every step that has more than one: first the row of the run, then the finished runs that the
 * step reads, then the people, each in the order of their ids. In a serializable transaction a row that somebody else has changed in
 * the meantime ends the step, and it is tried again with what holds now. Whoever hides the pay of a person or shows it again has
 * the person first and then the run. When that and a step wait for each other the database ends one of them, and that one is tried again too.
 */
export async function lockRun(tx: Tx, { id, companyId }: Pick<PayrollRun, 'id' | 'companyId'>): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
}

/** What a review stands on, once its run is locked: no finished run goes back to draft, and nobody in this one is changed, until it is done. */
export async function lockForReview(tx: Tx, { id, companyId }: Pick<PayrollRun, 'id' | 'companyId'>, employeeIds: string[]): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payroll_runs WHERE company_id = ${companyId}::uuid AND id <> ${id}::uuid AND status <> 'DRAFT' ORDER BY id FOR SHARE`;
  await lockPeople(tx, companyId, employeeIds);
}
