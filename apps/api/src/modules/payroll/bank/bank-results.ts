import { Injectable } from '@nestjs/common';
import { type HrBankAttempt, type HrBankAttemptState, type HrBankRelease, type PayrollRun, type Prisma, RoleName } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { companyTimeZone, companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PayrollBooks } from '../books/payroll-books.service';
import { parseDay } from '../pay-lines';
import { PayrollService } from '../payroll.service';
import { PayslipFilesQueue } from '../payslips/payslip-files.jobs';
import { afterPaid, BooksRefused, takeBack } from '../payments/payment-results';
import { isTold, type NamedLine, tellOfPayments, WITH_PERSON } from '../payments/payment-store';
import { lockRun } from '../run/locks';
import { money } from '../statutory/pay-view';

/**
 * What the bank, or the Owner for the bank, says of an instruction, applied to the payment. It happened at the bank already, so nothing here
 * refuses it: when the books do not take the entry, the money is recorded without one and the attempt says so.
 */

type Tx = Prisma.TransactionClient;
export type AttemptWithRelease = HrBankAttempt & { release: Pick<HrBankRelease, 'releasedById' | 'releasedAt' | 'bank'> };
type At = { attempt: HrBankAttempt; run: PayrollRun; line: NamedLine | null; isHidden: boolean };
export type BankSays = { paidOn?: string; reference?: string; bankRef?: string; entryId?: string; code?: string; message?: string };

export const DAY_MS = 86_400_000;
/** So long after "paid" the bank is still asked, once a day, whether the money came back. */
export const WATCH_DAYS = 7;

const DISPUTED = 'The bank says that it did not pay this, although it was recorded as paid by hand. Look at your bank statement.';
const PAID_AFTER_ALL = 'The bank paid this after all.';
const ALSO_IN_A_FILE = `${PAID_AFTER_ALL} It also stood in a bank file: if that file was uploaded, the person was paid twice.`;
const MAYBE_TWICE = `${PAID_AFTER_ALL} If it was paid another way too, the person was paid twice. Look at your bank statement.`;
const UNPAID_AGAIN = ['OPEN', 'HELD'];

/** The one who released acts, also when no one is signed in. */
export const actorOf = (companyId: string, userId: string): RequestUser => ({
  id: userId, email: '', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:private', 'payroll:read', 'payroll:manage'],
});

type Done = { run: PayrollRun; isHidden: boolean };

const cut = (text: string | undefined, most: number) => text?.slice(0, most) ?? null;

@Injectable()
export class BankResults {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    readonly payroll: PayrollService,
    private readonly payslipFiles: PayslipFilesQueue,
    readonly books: PayrollBooks,
  ) {}

  /** The money reached the person. False: the attempt was not in one of these states any more. `byHand`: the Owner says it, not the bank. */
  async paid(attemptId: string, user: RequestUser, says: BankSays, from: readonly HrBankAttemptState[], now: Date, byHand = false): Promise<boolean> {
    let released = 0;
    const done = await this.apply(attemptId, from, async (tx, at, withoutBooks) => {
      released = at.line?.state === 'SENT' ? await this.markPaid(tx, user, at, says, withoutBooks, now) : 0;
      await tx.hrBankAttempt.update({
        where: { id: at.attempt.id },
        data: { state: 'PAID', byHand, paidAt: now, answeredAt: now, bankRef: cut(says.bankRef, 100), code: null, message: notBooked(withoutBooks), nextCheckAt: new Date(now.getTime() + DAY_MS) },
      });
    });
    if (released) await this.payslipFiles.begin();
    if (done) await this.log(user, done, 'PAYMENT_PAID', byHand);
    return done !== null;
  }

  /** The bank does not pay it, so the person is to be paid again. */
  async refused(attemptId: string, user: RequestUser, says: BankSays, from: readonly HrBankAttemptState[], now: Date, byHand = false): Promise<boolean> {
    const done = await this.apply(attemptId, from, async (tx, { attempt, run, line, isHidden }) => {
      const message = cut(says.message, 500);
      if (line?.state === 'SENT') {
        await tx.hrPayment.update({ where: { id: line.id }, data: { state: 'OPEN', bankAccountId: null, changedById: user.id, changedAt: now } });
        await tellOfPayments(tx, user, run, byHand ? 'PAYMENT_NOT_PAID' : 'PAYMENT_BANK_REFUSED', [{ employeeId: line.employeeId, isHidden, changes: [{ field: 'amount', to: money(line.amount) }] }], message ?? undefined);
      }
      // What somebody said the bank did not pay is still asked about: the bank may hold it all the same.
      await tx.hrBankAttempt.update({ where: { id: attempt.id }, data: { state: 'REJECTED', byHand, entryId: cut(says.entryId, 100), code: cut(says.code, 40), message, answeredAt: now, nextCheckAt: byHand ? new Date(now.getTime() + DAY_MS) : null } });
    });
    if (done) await this.log(user, done, 'PAYMENT_BANK_REFUSED', byHand);
    return done !== null;
  }

  /** The money came back. A new payment with a reference of its own is made for the person. */
  async returned(attemptId: string, user: RequestUser, says: BankSays, from: readonly HrBankAttemptState[], now: Date): Promise<boolean> {
    const done = await this.apply(attemptId, from, async (tx, at, withoutBooks) => {
      const { attempt } = at;
      const why = cut(says.message, 500) ?? 'The bank gave the money back.';
      let { run, line } = at;
      // Back before anybody heard that it was paid: both happened, one after the other.
      if (line?.state === 'SENT') {
        await this.markPaid(tx, user, at, says, withoutBooks, now);
        run = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
        line = await tx.hrPayment.findUnique({ where: { id: line.id }, include: WITH_PERSON });
      }
      // Not when somebody has said so at the payment already.
      if (line?.state === 'PAID') {
        const today = await companyToday(tx, line.companyId);
        await takeBack(this, tx, user, run, line, { as: 'CAME_BACK', undoneOn: today < line.paidOn! ? line.paidOn! : today, reason: why, booksAccountId: null, byBank: true, withoutBooks: withoutBooks !== null });
      }
      await tx.hrBankAttempt.update({
        where: { id: attempt.id },
        data: { state: 'RETURNED', answeredAt: now, bankRef: cut(says.bankRef, 100) ?? attempt.bankRef, code: cut(says.code, 40), message: cut([why, notBooked(withoutBooks)].filter(Boolean).join(' '), 500), nextCheckAt: null },
      });
    });
    if (done) await this.log(user, done, 'PAYMENT_CAME_BACK');
    return done !== null;
  }

  /** The bank says "not paid" of what was recorded as paid by hand. Nothing is undone by itself: it can now be taken back as a mistake. */
  async disputed(attemptId: string, user: RequestUser, says: BankSays, now: Date): Promise<void> {
    await this.apply(attemptId, ['PAID'], async (tx, at) => {
      if (!at.attempt.byHand) return false;
      await tx.hrBankAttempt.update({ where: { id: at.attempt.id }, data: { state: 'REJECTED', entryId: cut(says.entryId, 100), code: cut(says.code, 40), message: DISPUTED, answeredAt: now, nextCheckAt: null } });
      await this.lookAt(tx, user, at);
    });
  }

  /** The bank paid what the Owner had said it did not pay. */
  async paidAfterAll(attemptId: string, user: RequestUser, says: BankSays, now: Date): Promise<void> {
    let released = 0;
    const done = await this.apply(attemptId, ['REJECTED'], async (tx, at, withoutBooks) => {
      const { attempt, run, line } = at;
      released = 0;
      if (!attempt.byHand) return false;
      // Released again since: that attempt has the same reference and learns of this itself.
      if (await tx.hrBankAttempt.findFirst({ where: { companyId: attempt.companyId, paymentId: attempt.paymentId, queuedAt: { gt: attempt.queuedAt }, state: { not: 'REJECTED' } }, select: { id: true } })) return false;
      if (line && UNPAID_AGAIN.includes(line.state) && (run.status === 'APPROVED' || run.status === 'PAID')) {
        released = await this.markPaid(tx, user, { ...at, line: { ...line, fileId: null, file: null } }, says, withoutBooks, now);
        const message = [line.fileId ? ALSO_IN_A_FILE : PAID_AFTER_ALL, notBooked(withoutBooks)].filter(Boolean).join(' ').slice(0, 500);
        await tx.hrBankAttempt.update({ where: { id: attempt.id }, data: { state: 'PAID', byHand: false, paidAt: now, answeredAt: now, bankRef: cut(says.bankRef, 100), code: null, message, nextCheckAt: new Date(now.getTime() + DAY_MS) } });
      } else {
        await tx.hrBankAttempt.update({ where: { id: attempt.id }, data: { byHand: false, answeredAt: now, bankRef: cut(says.bankRef, 100), message: MAYBE_TWICE, nextCheckAt: null } });
      }
      await this.lookAt(tx, user, at);
    });
    if (released) await this.payslipFiles.begin();
    if (done) await this.log(user, done, 'PAYMENT_PAID');
  }

  /** The bank has not said anything final for long. Told once. */
  async stale(attemptId: string, user: RequestUser, now: Date): Promise<void> {
    await this.apply(attemptId, ['QUEUED', 'SENDING', 'AT_BANK', 'AWAITING_APPROVAL'], async (tx, at) => {
      if (at.attempt.staleToldAt || at.line?.state !== 'SENT') return false;
      await tx.hrBankAttempt.update({ where: { id: at.attempt.id }, data: { staleToldAt: now } });
      await this.lookAt(tx, user, at);
      return false;
    });
  }

  private lookAt(tx: Tx, user: RequestUser, { attempt, run, isHidden }: At): Promise<void> {
    return tellOfPayments(tx, user, run, 'PAYMENT_BANK_CHECK', [{ employeeId: attempt.employeeId, isHidden, changes: [{ field: 'amount', to: money(attempt.amount) }] }]);
  }

  private async markPaid(tx: Tx, user: RequestUser, { attempt, run, line }: At, says: BankSays, withoutBooks: string | null, now: Date): Promise<number> {
    const [today, timeZone] = [await companyToday(tx, attempt.companyId), await companyTimeZone(tx, attempt.companyId)];
    const releasedOn = businessDate(attempt.queuedAt, timeZone);
    const said = says.paidOn ? parseDay(says.paidOn) : today;
    // Between the day of the release and today, whatever the bank writes.
    const paidOn = said < releasedOn ? releasedOn : said > today ? today : said;
    const reference = cut(says.reference ?? says.bankRef, 100) ?? attempt.reference;
    await tx.hrPayment.update({ where: { id: line!.id }, data: { state: 'PAID', how: 'BANK', paidOn, reference, bankAccountId: attempt.bankAccountId, fileId: null, changedById: user.id, changedAt: now } });
    return afterPaid(this, tx, user, run, [line!], {
      how: 'BANK', paidOn, reference, fileId: null, booksAccountId: attempt.booksAccountId, unpaidInBooks: attempt.unpaidInBooks, byBank: true, withoutBooks: withoutBooks !== null,
    }, now);
  }

  /**
   * One change under the lock of the run, once the attempt is still in one of `from`. A second time without the books when they refuse.
   * Answers the run and whether the pay is hidden, or null when nothing was done or `work` answers false.
   */
  private async apply(attemptId: string, from: readonly HrBankAttemptState[], work: (tx: Tx, at: At, withoutBooks: string | null) => Promise<boolean | void>): Promise<Done | null> {
    const found = await this.prisma.hrBankAttempt.findUnique({ where: { id: attemptId }, select: { companyId: true, runId: true, employeeId: true } });
    if (!found) return null;
    const { companyId, runId, employeeId } = found;
    const go = (withoutBooks: string | null) => runSerializableTxWithRetry(this.prisma, async (tx) => {
      await lockRun(tx, { id: runId, companyId });
      await lockPeople(tx, companyId, [employeeId]);
      const attempt = await tx.hrBankAttempt.findUniqueOrThrow({ where: { id: attemptId } });
      if (!from.includes(attempt.state)) return null;
      const run = await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } });
      const line = await tx.hrPayment.findUnique({ where: { id: attempt.paymentId }, include: WITH_PERSON });
      // Also when the payment is gone: what is told of hidden pay stays hidden.
      const person = await tx.employee.findFirst({ where: { id: employeeId, companyId }, select: { payHiddenAt: true } });
      const isHidden = !!person?.payHiddenAt;
      const isDone = await work(tx, { attempt, run, line, isHidden }, withoutBooks);
      return isDone === false ? null : { run, isHidden };
    });
    return go(null).catch((error: unknown) => {
      if (error instanceof BooksRefused) return go(error.message);
      throw error;
    });
  }

  /** As at the payments by hand: never an amount or a name, and nothing of a run of the Owner's or of hidden pay. */
  private async log(user: RequestUser, { run, isHidden }: Done, event: string, byHand = false): Promise<void> {
    if (!isTold(run, [{ employee: { payHiddenAt: isHidden ? new Date(0) : null } }])) return;
    await this.audit.logRequired({ companyId: run.companyId, userId: user.id, action: 'UPDATE', entityType: 'PAYROLL_PAYMENT', entityId: run.id, newValues: { event, by: byHand ? 'OWNER' : 'BANK' } });
  }
}

const notBooked = (why: string | null) => (why === null ? null : `Not entered in the books. Tell your accountant. ${why}`.slice(0, 500));
