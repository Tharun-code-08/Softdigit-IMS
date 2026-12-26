import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { FINISHED } from '../month/finished';
import { monthOfRun, type RunOf } from '../month/month-now';
import { loadMonth } from '../month/month.loader';
import { personMonth } from '../month/person-month';
import { monthInWords, monthText } from '../pay-months';
import { lockRun } from './locks';

/**
 * A finished run takes nobody any more. So nobody may become the Owner's for a month whose run of the Owner's is finished while no
 * finished run holds that month for them: neither run would pay it. Only the Owner comes this far, so the refusals name the run.
 * The other way round, somebody who is shown again keeps a place in the Owner's draft for a month whose run of HR is finished.
 */

type Tx = Prisma.TransactionClient;
type OwnersRun = Pick<RunOf, 'id' | 'periodYear' | 'periodMonth'>;
const isOfMonth = ({ periodYear, periodMonth }: OwnersRun) => (run: OwnersRun) => run.periodYear === periodYear && run.periodMonth === periodMonth;

const refusal = (run: OwnersRun, message: string) =>
  new ConflictException({ message, code: 'OWNERS_RUN_FINISHED', details: { run: { id: run.id, month: monthText(monthOfRun(run).start), ownerOnly: true } } });

/** Before the pay of somebody is hidden. */
export async function assertOwnersRunsTake(tx: Tx, companyId: string, employeeId: string): Promise<void> {
  const finished = await tx.payrollRun.findMany({
    where: { companyId, type: 'MONTHLY', ...FINISHED }, orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }], select: { id: true, periodYear: true, periodMonth: true, ownerOnly: true },
  });
  const [owners, ofHr] = [finished.filter(({ ownerOnly }) => ownerOnly), finished.filter(({ ownerOnly }) => !ownerOnly)];
  for (const run of owners) {
    if (ofHr.some(isOfMonth(run))) continue;
    const month = monthOfRun(run);
    const { people: [person], ...company } = await loadMonth(tx, companyId, month.start, { employeeId });
    if (person.whose.taken || !personMonth(person, company, month)) continue;
    const name = monthInWords(month.start);
    throw refusal(run, `Your own run of ${name} is finished, and the payroll of ${name.split(' ')[0]} is not. Hide this pay after that payroll is approved, or send your own run back first.`);
  }
}

/**
 * Before the pay of somebody is shown again, while it is still hidden: a payslip without lines in each draft of the Owner's that is the
 * last one to take a month of theirs, unless it holds them already. Otherwise nobody would hear that they are in no run. The draft is
 * out of date by it, and calculating it writes the lines.
 */
export async function keepPlaces(tx: Tx, companyId: string, employeeId: string): Promise<void> {
  const runs = await tx.payrollRun.findMany({
    where: { companyId, type: 'MONTHLY', OR: [{ ownerOnly: true, method: 'FULL', status: 'DRAFT' }, { ownerOnly: false, ...FINISHED }] },
    orderBy: { id: 'asc' }, select: { id: true, periodYear: true, periodMonth: true, ownerOnly: true },
  });
  const [drafts, ofHr] = [runs.filter(({ ownerOnly }) => ownerOnly), runs.filter(({ ownerOnly }) => !ownerOnly)];
  for (const run of drafts) {
    if (!ofHr.some(isOfMonth(run))) continue;
    // Whoever calculates it or sends it for review in this moment is done first, or waits.
    await lockRun(tx, { id: run.id, companyId });
    const month = monthOfRun(run);
    const { people: [person], ...company } = await loadMonth(tx, companyId, month.start, { employeeId });
    if (person.whose.taken || !personMonth(person, company, month)) continue;
    await tx.payslip.createMany({ data: [{ runId: run.id, companyId, employeeId, forYear: run.periodYear, forMonth: run.periodMonth }], skipDuplicates: true });
  }
}

/** Before a run of HR's goes back to draft, which gives up whoever was hidden since. */
export async function assertOwnersRunTakes(tx: Tx, { id: runId, companyId, periodYear, periodMonth }: RunOf): Promise<void> {
  const own = await tx.payrollRun.findFirst({ where: { companyId, periodYear, periodMonth, type: 'MONTHLY', ownerOnly: true, ...FINISHED }, select: { id: true, periodYear: true, periodMonth: true } });
  if (!own || !(await tx.payslip.count({ where: { runId, employee: { payHiddenAt: { not: null } } } }))) return;
  throw refusal(own, `Your own run of ${monthInWords(monthOfRun(own).start)} is finished, and this one holds pay that you have hidden since. Send your own run back first.`);
}
