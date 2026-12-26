import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { recordHrChange, TAX_LEFT } from '../../employees/hr-history';
import { FINISHED, FOR_EARLIER_MONTHS } from '../month/finished';
import { monthNow, monthOfRun, type RunNow, type RunOf } from '../month/month-now';
import { loadMonth } from '../month/month.loader';
import { personMonth } from '../month/person-month';
import { monthInWords, monthText } from '../pay-months';
import { RUN_OF_A_MONTH } from '../run-method';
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
    // A real change of the row, not a mere lock: whoever waits for it to calculate the run then looks again, and sees this payslip.
    await tx.$executeRaw`UPDATE payroll_runs SET updated_at = updated_at WHERE id = ${run.id}::uuid AND company_id = ${companyId}::uuid`;
    await tx.payslip.createMany({ data: [{ runId: run.id, companyId, employeeId, forYear: run.periodYear, forMonth: run.periodMonth }], skipDuplicates: true });
  }
}

/**
 * What the Owner reads before an own run is sent for review or back to draft. A run of HR's counts with what this one took, so one in
 * review that holds the same people can be out of date once this one changes. Null: there is none.
 */
export async function warningBeforeStep(db: Pick<Tx, 'payrollRun'>, { id: runId, companyId }: Pick<RunOf, 'id' | 'companyId'>): Promise<string | null> {
  const takes = { runId, OR: [{ statutory: { some: { OR: [{ professionalTax: { gt: 0 } }, { professionalTaxBefore: { gt: 0 } }] } } }, { lines: { some: FOR_EARLIER_MONTHS } }] } satisfies Prisma.PayslipWhereInput;
  const inReview = await db.payrollRun.findMany({
    where: { companyId, ...RUN_OF_A_MONTH, method: 'FULL', status: 'REVIEW', payslips: { some: { employee: { payslips: { some: takes } } } } },
    orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }], select: { periodYear: true, periodMonth: true },
  });
  if (!inReview.length) return null;
  return `The payroll of ${inReview.map((run) => monthInWords(monthOfRun(run).start)).join(' and ')} is in review and counts with what this run takes. It can be out of date when this run changes.`;
}

/**
 * When somebody else approves a run of HR's. They are not told what only the Owner has to look at, and nothing stops them. The Owner
 * gets a line for each person, and is told of it.
 */
export async function leaveToOwner(tx: Tx, user: RequestUser, run: RunNow): Promise<void> {
  const { month, included } = await monthNow(tx, user, run);
  // Somebody can have several payslips in it.
  const people = new Set(included.filter(({ notes }) => notes.some(({ onlyOwner }) => onlyOwner)).map(({ person }) => person.id));
  for (const employeeId of people) await recordHrChange(tx, user, { action: TAX_LEFT, employeeId, ownerOnly: true, changes: [{ field: 'month', to: monthText(month.start) }] });
}

/** Before a run of HR's goes back to draft, which gives up whoever was hidden since. */
export async function assertOwnersRunTakes(tx: Tx, { id: runId, companyId, periodYear, periodMonth }: RunOf): Promise<void> {
  const own = await tx.payrollRun.findFirst({ where: { companyId, periodYear, periodMonth, type: 'MONTHLY', ownerOnly: true, ...FINISHED }, select: { id: true, periodYear: true, periodMonth: true } });
  if (!own || !(await tx.payslip.count({ where: { runId, employee: { payHiddenAt: { not: null } } } }))) return;
  throw refusal(own, `Your own run of ${monthInWords(monthOfRun(own).start)} is finished, and this one holds pay that you have hidden since. Send your own run back first.`);
}
