import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { FINISHED } from '../month/finished';
import { monthOfRun, type RunOf } from '../month/month-now';
import { loadMonth } from '../month/month.loader';
import { personMonth } from '../month/person-month';
import { monthInWords, monthText } from '../pay-months';

/**
 * A finished run takes nobody any more. So nobody may become the Owner's for a month whose run of the Owner's is finished while no
 * finished run holds that month for them: neither run would pay it. Only the Owner comes this far, so the refusals name the run.
 */

type Tx = Prisma.TransactionClient;
type OwnersRun = Pick<RunOf, 'id' | 'periodYear' | 'periodMonth'>;

const refusal = (run: OwnersRun, message: string) =>
  new ConflictException({ message, code: 'OWNERS_RUN_FINISHED', details: { run: { id: run.id, month: monthText(monthOfRun(run).start), ownerOnly: true } } });

/** Before the pay of somebody is hidden. */
export async function assertOwnersRunsTake(tx: Tx, companyId: string, employeeId: string): Promise<void> {
  const finished = await tx.payrollRun.findMany({
    where: { companyId, type: 'MONTHLY', ...FINISHED }, orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }], select: { id: true, periodYear: true, periodMonth: true, ownerOnly: true },
  });
  const [owners, ofHr] = [finished.filter(({ ownerOnly }) => ownerOnly), finished.filter(({ ownerOnly }) => !ownerOnly)];
  for (const run of owners) {
    if (ofHr.some(({ periodYear, periodMonth }) => periodYear === run.periodYear && periodMonth === run.periodMonth)) continue;
    const month = monthOfRun(run);
    const { people: [person], ...company } = await loadMonth(tx, companyId, month.start, { employeeId });
    if (person.whose.taken || !personMonth(person, company, month)) continue;
    const name = monthInWords(month.start);
    throw refusal(run, `Your own run of ${name} is finished, and the payroll of ${name.split(' ')[0]} is not. Hide this pay after that payroll is approved, or send your own run back first.`);
  }
}

/** Before a run of HR's goes back to draft, which gives up whoever was hidden since. */
export async function assertOwnersRunTakes(tx: Tx, { id: runId, companyId, periodYear, periodMonth }: RunOf): Promise<void> {
  const own = await tx.payrollRun.findFirst({ where: { companyId, periodYear, periodMonth, type: 'MONTHLY', ownerOnly: true, ...FINISHED }, select: { id: true, periodYear: true, periodMonth: true } });
  if (!own || !(await tx.payslip.count({ where: { runId, employee: { payHiddenAt: { not: null } } } }))) return;
  throw refusal(own, `Your own run of ${monthInWords(monthOfRun(own).start)} is finished, and this one holds pay that you have hidden since. Send your own run back first.`);
}
