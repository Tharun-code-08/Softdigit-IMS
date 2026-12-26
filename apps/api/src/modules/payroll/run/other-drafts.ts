import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { type HrChange, recordHrChange } from '../../employees/hr-history';
import { payMonth } from '../month-pay';
import { formatDay } from '../pay-lines';
import { monthText } from '../pay-months';
import { hideOldTotals } from './hidden-totals';

type Tx = Prisma.TransactionClient;
type Made = { type: 'LEAVER' | 'EXTRA' | 'MONTHLY'; periodYear: number; periodMonth: number; lastDay: Date | null };

/** What the history says of the run itself, when it is made and when it is deleted. */
export const aboutOther = ({ type, periodYear, periodMonth, lastDay }: Made): HrChange[] => [
  { field: 'type', to: type }, { field: 'period', to: monthText(payMonth(periodYear, periodMonth).start) }, ...(lastDay ? [{ field: 'lastDay', to: formatDay(lastDay) }] : []),
];

/**
 * Deletes these drafts of leaver and extra runs, with everything that was typed for them. A line about a leaver run names the person. Where a
 * bank file was made the run itself stays with its files, because somebody may have one still and upload it: then nobody is in it any more, and
 * it is in no list and in nobody's way.
 */
export async function deleteOtherDrafts(tx: Tx, user: RequestUser, companyId: string, ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const which = { id: { in: [...ids] }, companyId, status: 'DRAFT', type: { not: 'MONTHLY' } } satisfies Prisma.PayrollRunWhereInput;
  const drafts = await tx.payrollRun.findMany({
    where: which, orderBy: { id: 'asc' },
    select: { id: true, type: true, periodYear: true, periodMonth: true, lastDay: true, ownerOnly: true, people: { select: { employeeId: true, employee: { select: { payHiddenAt: true } } } }, paymentFiles: { take: 1, select: { id: true } },
      payslips: { where: { employee: { payHiddenAt: { not: null } } }, select: { employeeId: true } },
    },
  });
  await hideOldTotals(tx, companyId, drafts.filter(({ ownerOnly }) => !ownerOnly).flatMap(({ payslips }) => payslips));
  const [runId, kept] = [{ in: drafts.map(({ id }) => id) }, drafts.filter(({ paymentFiles }) => paymentFiles.length).map(({ id }) => id)];
  // The payslips first: a line keeps the input that it came from.
  await tx.payslip.deleteMany({ where: { runId } });
  await tx.hrPayInput.deleteMany({ where: { companyId, runId } });
  await tx.hrRunPerson.deleteMany({ where: { companyId, runId } });
  await tx.payrollRun.updateMany({ where: { id: { in: kept } }, data: { grossTotal: 0, deductionsTotal: 0, netTotal: 0, employeeCount: 0 } });
  await tx.payrollRun.deleteMany({ where: { id: { in: drafts.map(({ id }) => id).filter((id) => !kept.includes(id)) } } });
  for (const run of drafts) {
    // One in which everybody is hidden was not there for others, and its lines are kept from them by this one (hr-history.service.ts).
    const ownerOnly = run.ownerOnly || (run.people.length > 0 && run.people.every(({ employee }) => employee.payHiddenAt !== null));
    await recordHrChange(tx, user, { action: 'RUN_DELETED', runId: run.id, ownerOnly, ...(run.type === 'LEAVER' && { employeeId: run.people[0]?.employeeId }), changes: aboutOther(run) });
  }
}
