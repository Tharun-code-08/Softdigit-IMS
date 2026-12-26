import type { PayrollRun, Prisma } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';
import { shareMonths } from '../../hr-setup/month-lock';
import { MONTHS_BACK } from '../month/finished';
import { payMonth } from '../month-pay';
import { monthsLater } from '../pay-months';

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
 * For a step of a leaver or an extra run: its people first, and then the run. A last working day that changes has the person too, so it never
 * passes a step. Nobody is added to such a run or taken out of it by its own steps.
 */
export async function lockPeopleOf(tx: Tx, { id, companyId }: Pick<PayrollRun, 'id' | 'companyId'>, lock: (employeeIds: string[]) => Promise<void> = (ids) => lockPeople(tx, companyId, ids)): Promise<void> {
  const people = await tx.hrRunPerson.findMany({ where: { runId: id, companyId }, select: { employeeId: true } });
  await lock(people.map(({ employeeId }) => employeeId));
}

/** Last in an approval, before the charge that all runs of a month share is worked out: two of them come one after the other. */
export async function lockCharge(tx: Tx, companyId: string): Promise<void> {
  await tx.$executeRaw`UPDATE hr_payroll SET changed_at = changed_at WHERE company_id = ${companyId}::uuid`;
}

/**
 * Before every other lock of a review: the closed days that it stands on, of its own month and of the earlier ones that it looks at again, with
 * the last week before them. Nobody opens one of these months meanwhile. In a serializable transaction a month that was opened since it began
 * ends the step, and it is tried again with what holds now.
 */
export async function lockClosedDays(tx: Tx, { companyId, periodYear, periodMonth }: Pick<PayrollRun, 'companyId' | 'periodYear' | 'periodMonth'>): Promise<void> {
  await shareMonths(tx, companyId);
  const month = payMonth(periodYear, periodMonth).start;
  await tx.$queryRaw`SELECT id FROM hr_month_locks WHERE company_id = ${companyId}::uuid AND month BETWEEN ${monthsLater(month, -MONTHS_BACK - 1)}::date AND ${month}::date ORDER BY id FOR SHARE`;
}

/** What a review stands on, once its run is locked: no finished run goes back to draft, and nobody in this one is changed, until it is done. */
export async function lockForReview(tx: Tx, { id, companyId }: Pick<PayrollRun, 'id' | 'companyId'>, employeeIds: string[]): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payroll_runs WHERE company_id = ${companyId}::uuid AND id <> ${id}::uuid AND status <> 'DRAFT' ORDER BY id FOR SHARE`;
  await lockPeople(tx, companyId, employeeIds);
}
