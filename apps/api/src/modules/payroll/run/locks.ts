import type { PayrollRun, Prisma } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';
import { shareMonths } from '../../hr-setup/month-lock';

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

/**
 * Before every other lock of a review: the closed days that it stands on. Nobody opens the month again meanwhile. In a serializable
 * transaction a month that was opened since it began ends the step, and it is tried again with what holds now.
 */
export async function lockClosedDays(tx: Tx, { companyId, periodYear, periodMonth }: Pick<PayrollRun, 'companyId' | 'periodYear' | 'periodMonth'>): Promise<void> {
  await shareMonths(tx, companyId);
  const month = new Date(Date.UTC(periodYear, periodMonth - 1, 1));
  await tx.$queryRaw`SELECT id FROM hr_month_locks WHERE company_id = ${companyId}::uuid AND month = ${month}::date ORDER BY id FOR SHARE`;
}

/** What a review stands on, once its run is locked: no finished run goes back to draft, and nobody in this one is changed, until it is done. */
export async function lockForReview(tx: Tx, { id, companyId }: Pick<PayrollRun, 'id' | 'companyId'>, employeeIds: string[]): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payroll_runs WHERE company_id = ${companyId}::uuid AND id <> ${id}::uuid AND status <> 'DRAFT' ORDER BY id FOR SHARE`;
  await lockPeople(tx, companyId, employeeIds);
}
