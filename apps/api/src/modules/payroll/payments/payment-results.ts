import { HttpException } from '@nestjs/common';
import type { HrPaymentHow, PayrollRun, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { type HrChange, recordHrChange } from '../../employees/hr-history';
import type { PayrollBooks } from '../books/payroll-books.service';
import { formatDay } from '../pay-lines';
import { type PayrollService, runChanges } from '../payroll.service';
import { releasePayslips, withPrinted } from '../payslips/payslip-versions';
import { money } from '../statutory/pay-view';
import { lastPayment } from './payment-lines';
import { fileChanges, type NamedLine, tellOfPayments } from './payment-store';

/** What follows when money was paid or came back, whoever says so: a person, or the bank. In the transaction that says it. */

type Tx = Prisma.TransactionClient;
type Deps = { payroll: PayrollService; books: PayrollBooks };

/** A refusal of the books, apart from every other failure: what a bank did has happened whether they take it or not. */
export class BooksRefused extends Error {}

/** `byBank`: a refusal of the books is thrown as BooksRefused, so that the caller can record the money without its entry. */
const asBooks = <T>(byBank: boolean, work: Promise<T>): Promise<T> =>
  work.catch((error: unknown) => {
    throw byBank && error instanceof HttpException ? new BooksRefused(error.message) : error;
  });

/** The run is paid when nobody is open, held or with the bank any more, whoever sees them. */
export async function finishRun({ payroll }: Pick<Deps, 'payroll'>, tx: Tx, user: RequestUser, run: PayrollRun, now: Date): Promise<void> {
  if (await tx.hrPayment.findFirst({ where: { runId: run.id, state: { in: ['OPEN', 'HELD', 'SENT'] } }, select: { id: true } })) return;
  const paid = await tx.hrPayment.findMany({ where: { runId: run.id, state: 'PAID' }, select: { paidOn: true, reference: true, employee: { select: { payHiddenAt: true } } } });
  const { paymentDate, paymentReference } = lastPayment(paid);
  await payroll.moveRun(tx, run.companyId, run.id, 'APPROVED', { status: 'PAID', paidById: user.id, paidAt: now, paymentDate, paymentReference });
  // Both can be those of somebody whose pay is hidden, also once it is shown again. The run itself has them.
  const isWhole = run.ownerOnly || !paid.some((line) => line.employee.payHiddenAt);
  await recordHrChange(tx, user, {
    action: 'RUN_PAID', runId: run.id, ownerOnly: run.ownerOnly,
    changes: [...runChanges(run, run.netTotal), ...(isWhole ? [...(paymentReference ? [{ field: 'paymentReference', to: paymentReference }] : []), { field: 'paymentDate', to: formatDay(paymentDate) }] : [])],
  });
}

export type Paid = {
  how: HrPaymentHow; paidOn: Date; reference: string | null; fileId: string | null; booksAccountId: string | null; unpaidInBooks: boolean;
  byBank?: boolean; withoutBooks?: boolean;
};

/**
 * Right after these payments are written as PAID: their payslips are given out, the books take them, the history is told and the run is
 * closed once nobody is left. `lines`: as they were before. Answers how many payslips were given out.
 */
export async function afterPaid(deps: Deps, tx: Tx, user: RequestUser, run: PayrollRun, lines: readonly NamedLine[], { how, paidOn, reference, fileId, booksAccountId, unpaidInBooks, byBank = false, withoutBooks = false }: Paid, now: Date): Promise<number> {
  // Whatever else follows from the payment of these people belongs here: in the same transaction, before the run is closed.
  // A payslip is due with the payment at the latest. One that cannot be given out does not keep anybody from being paid.
  const released = await releasePayslips(tx, user, run, await withPrinted(tx, run, lines.map(({ employeeId }) => employeeId)));
  const account = withoutBooks ? null : await asBooks(byBank, deps.books.paid(tx, user, run, lines, { how, paidOn, reference, booksAccountId, unpaidInBooks }));
  await tellOfPayments(tx, user, run, 'PAYMENT_PAID', lines.map((line) => ({
    employeeId: line.employeeId, isHidden: line.employee.payHiddenAt !== null,
    changes: [
      { field: 'amount', to: money(line.amount) }, { field: 'how', to: how }, { field: 'paidOn', to: formatDay(paidOn) }, ...(reference ? [{ field: 'reference', to: reference }] : []), ...(account ? [{ field: 'account', to: account }] : []),
      ...fileChanges(fileId ? 'file' : 'notPaidBy', line.file ? [line.file] : []),
    ],
  })));
  await finishRun(deps, tx, user, run, now);
  return released;
}

export type TakenBack = {
  as: 'CAME_BACK' | 'MISTAKE'; undoneOn: Date; reason: string; booksAccountId: string | null;
  byBank?: boolean; withoutBooks?: boolean;
};

/** A payment that was made is not any more. The person is then to be paid again, by a new payment with a reference of its own. */
export async function takeBack(deps: Deps, tx: Tx, user: RequestUser, run: PayrollRun, line: NamedLine, { as, undoneOn, reason, booksAccountId, byBank = false, withoutBooks = false }: TakenBack): Promise<void> {
  const { id, companyId, employeeId, amount, fileId, bankAccountId } = line;
  const now = new Date();
  const by = { changedById: user.id, changedAt: now };
  await tx.hrPayment.update({ where: { id }, data: { state: as, undoneOn, reason, ...by } });
  // The bank has finished with a payment that came back. After a mistake the file can still be uploaded, so the person still stands in it.
  const stays = as === 'MISTAKE' && fileId ? { fileId, bankAccountId } : {};
  await tx.hrPayment.create({ data: { companyId, runId: run.id, employeeId, amount, ...stays, ...by, createdAt: now } });
  if (!withoutBooks) await asBooks(byBank, deps.books.paymentUndone(tx, user, run, line, { as, undoneOn, booksAccountId }));
  if (run.status === 'PAID') {
    await deps.payroll.moveRun(tx, companyId, run.id, 'PAID', { status: 'APPROVED', paidById: null, paidAt: null, paymentReference: null, paymentDate: null });
  }
  const changes: HrChange[] = [{ field: 'amount', to: money(amount) }, { field: 'undoneOn', to: formatDay(undoneOn) }];
  await tellOfPayments(tx, user, run, byBank ? 'PAYMENT_BANK_RETURNED' : as === 'CAME_BACK' ? 'PAYMENT_CAME_BACK' : 'PAYMENT_MISTAKE', [{ employeeId, isHidden: line.employee.payHiddenAt !== null, changes }], reason);
}
