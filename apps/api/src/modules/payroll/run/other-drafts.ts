import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { type HrChange, recordHrChange } from '../../employees/hr-history';
import { payMonth } from '../month-pay';
import { formatDay } from '../pay-lines';
import { monthText } from '../pay-months';

type Tx = Prisma.TransactionClient;
type Made = { type: 'LEAVER' | 'EXTRA' | 'MONTHLY'; periodYear: number; periodMonth: number; lastDay: Date | null };

/** What the history says of the run itself, when it is made and when it is deleted. */
export const aboutOther = ({ type, periodYear, periodMonth, lastDay }: Made): HrChange[] => [
  { field: 'type', to: type }, { field: 'period', to: monthText(payMonth(periodYear, periodMonth).start) }, ...(lastDay ? [{ field: 'lastDay', to: formatDay(lastDay) }] : []),
];

/** Deletes these drafts of leaver and extra runs, with everything that was typed for them. A line about a leaver run names the person. */
export async function deleteOtherDrafts(tx: Tx, user: RequestUser, companyId: string, ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const which = { id: { in: [...ids] }, companyId, status: 'DRAFT', type: { not: 'MONTHLY' } } satisfies Prisma.PayrollRunWhereInput;
  const drafts = await tx.payrollRun.findMany({
    where: which, orderBy: { id: 'asc' },
    select: { id: true, type: true, periodYear: true, periodMonth: true, lastDay: true, ownerOnly: true, people: { take: 1, select: { employeeId: true } }, paymentFiles: { take: 1, select: { id: true } } },
  });
  // Somebody may have the file still and upload it. The database keeps such a run too.
  if (drafts.some(({ paymentFiles }) => paymentFiles.length)) throw new ConflictException({ message: 'A bank file was made for this run, so it has to stay.', code: 'RUN_HAS_FILES' });
  // The payslips first: a line keeps the input that it came from.
  await tx.payslip.deleteMany({ where: { runId: { in: drafts.map(({ id }) => id) } } });
  await tx.payrollRun.deleteMany({ where: { id: { in: drafts.map(({ id }) => id) } } });
  for (const run of drafts) {
    await recordHrChange(tx, user, { action: 'RUN_DELETED', runId: run.id, ownerOnly: run.ownerOnly, ...(run.type === 'LEAVER' && { employeeId: run.people[0]?.employeeId }), changes: aboutOther(run) });
  }
}
