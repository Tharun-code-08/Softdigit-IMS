import { ConflictException } from '@nestjs/common';
import { type PayrollRun, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { PayrollPort } from '../../../common/ledger-port/payroll-port';
import { companyToday } from '../../../common/utils/tenant-today';
import { problemText } from '../books/books-text';
import { loadChosen } from '../books/slips.loader';
import { missedPfIn } from '../month/finished';
import { payMonth } from '../month-pay';
import { monthStart, monthText } from '../pay-months';
import { lockCharge } from '../run/locks';
import { adminDue, chargeEntryOf, entryText } from './due-entry';
import { type Due, dueId, dueOf } from './due-kinds';
import { factsFor, type LoadedDues } from './due-rules';
import { earlierOf, loadPaid, loadStands } from './due-stands';
import { loadDues } from './dues.loader';

type Tx = Prisma.TransactionClient;
const NOTHING = new Prisma.Decimal(0);

/** The entry belongs to the due, which has no row of its own. Always the same id for one due. */
function sourceIdOf(companyId: string, due: Due): string {
  const hex = createHash('sha256').update(`${companyId} ${dueId(due)}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Brings the entry of the admin charge of a due in line with the runs and the payments of now. After every step that can change it, and
 * behind lockCharge. As long as no payment of the due stands in the books there is none: what the runs have is not cleared yet.
 */
export async function settleCharge(tx: Tx, port: PayrollPort, { companyId, userId, today }: { companyId: string; userId: string; today: Date }, loaded: LoadedDues, due: Due): Promise<void> {
  const facts = due.kind === 'PF' ? factsFor(true, loaded, dueId(due)) : null;
  if (!facts) return;
  const [paid, payroll] = [await loadPaid(tx, companyId, due), await tx.hrPayroll.findUnique({ where: { companyId }, select: { defaultShopId: true } })];
  const last = paid.filter(({ booksAccountId }) => booksAccountId).at(-1);
  const amounts = last && payroll?.defaultShopId ? chargeEntryOf({
    kind: due.kind, stands: facts.waits ? { booked: [], notBooked: [] } : await loadStands(tx, companyId, loaded, facts), noPay: NOTHING, charges: facts.waits ? [] : (facts.charges ?? []), admin: facts.waits ? NOTHING : adminDue(facts, loaded),
    paid: paid.map(earlierOf), mainShop: payroll.defaultShopId,
  }, facts.waits) : [];
  const [problem] = await port.onSettled(tx, {
    companyId, userId, source: 'PAYROLL_DUES_CHARGE', id: sourceIdOf(companyId, due), day: last?.paidOn ?? today, today, amounts, reference: `PF ${monthText(due.period)}`, text: `Correction of ${entryText(due)}`, chosen: await loadChosen(tx, companyId),
  });
  if (problem) throw new ConflictException({ message: problemText(problem), code: problem.code });
}

/** For every month of which this run holds PF, once it is approved or sent back. Then its payslips are still there, so the months that it had before are done too. */
export async function settleRun(tx: Tx, port: PayrollPort, userId: string, { id: runId, companyId, periodYear, periodMonth }: Pick<PayrollRun, 'id' | 'companyId' | 'periodYear' | 'periodMonth'>): Promise<void> {
  if (!(await port.books(tx, companyId))) return;
  await lockCharge(tx, companyId);
  const slips = await tx.payslip.findMany({ where: { companyId, runId }, select: { statutory: { select: { month: true } }, lines: { where: { kind: 'PF_MISSED' }, select: { detail: true } } } });
  const months = [payMonth(periodYear, periodMonth).start, ...slips.flatMap(({ statutory, lines }) => [...statutory.map(({ month }) => month), ...missedPfIn(lines).map(({ month }) => monthStart(month))])];
  const paid = await tx.hrDuePayment.findMany({ where: { companyId, kind: 'PF', period: { in: months }, takenBackAt: null, booksAccountId: { not: null } }, distinct: ['period'], orderBy: { period: 'asc' }, select: { period: true } });
  if (!paid.length) return;
  const today = await companyToday(tx, companyId);
  const loaded = await loadDues(tx, companyId, today);
  for (const { period } of paid) await settleCharge(tx, port, { companyId, userId, today }, loaded, dueOf('PF', period));
}
