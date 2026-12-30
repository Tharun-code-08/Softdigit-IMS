import { Injectable } from '@nestjs/common';
import { type HrBankAttempt, type HrBankAttemptState, type HrBankRelease, type PayrollRun, type Prisma, RoleName } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { companyToday } from '../../../common/utils/tenant-today';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PayrollBooks } from '../books/payroll-books.service';
import { parseDay } from '../pay-lines';
import { PayrollService } from '../payroll.service';
import { PayslipFilesQueue } from '../payslips/payslip-files.jobs';
import { afterPaid, BooksRefused, takeBack } from '../payments/payment-results';
import { type NamedLine, tellOfPayments, WITH_PERSON } from '../payments/payment-store';
import { lockRun } from '../run/locks';
import { money } from '../statutory/pay-view';

/**
 * What the bank, or the Owner for the bank, says of an instruction, applied to the payment. It happened at the bank already, so nothing here
 * refuses it: when the books do not take the entry, the money is recorded without one and the attempt says so.
 */

type Tx = Prisma.TransactionClient;
export type AttemptWithRelease = HrBankAttempt & { release: Pick<HrBankRelease, 'releasedById' | 'releasedAt' | 'bank'> };
type At = { attempt: HrBankAttempt; run: PayrollRun; line: NamedLine | null };
export type BankSays = { paidOn?: string; reference?: string; bankRef?: string; entryId?: string; code?: string; message?: string };

export const DAY_MS = 86_400_000;
/** So long after "paid" the bank is still asked, once a day, whether the money came back. */
export const WATCH_DAYS = 7;

/** The one who released acts, also when no one is signed in. */
export const actorOf = (companyId: string, userId: string): RequestUser => ({
  id: userId, email: '', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:private', 'payroll:read', 'payroll:manage'],
});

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

  /** The money reached the person. False: the attempt was not in one of these states any more. */
  async paid(attemptId: string, user: RequestUser, says: BankSays, from: readonly HrBankAttemptState[], now: Date): Promise<boolean> {
    let released = 0;
    const done = await this.apply(attemptId, from, async (tx, at, withoutBooks) => {
      released = at.line?.state === 'SENT' ? await this.markPaid(tx, user, at, says, withoutBooks, now) : 0;
      await tx.hrBankAttempt.update({
        where: { id: at.attempt.id },
        data: { state: 'PAID', paidAt: now, answeredAt: now, bankRef: cut(says.bankRef, 100), code: null, message: notBooked(withoutBooks), nextCheckAt: new Date(now.getTime() + DAY_MS) },
      });
    });
    if (released) await this.payslipFiles.begin();
    if (done) await this.log(user, done, 'PAYMENT_PAID');
    return done !== null;
  }

  /** The bank does not pay it, so the person is to be paid again. */
  async refused(attemptId: string, user: RequestUser, says: BankSays, from: readonly HrBankAttemptState[], now: Date): Promise<boolean> {
    const done = await this.apply(attemptId, from, async (tx, { attempt, run, line }) => {
      const message = cut(says.message, 500);
      if (line?.state === 'SENT') {
        await tx.hrPayment.update({ where: { id: line.id }, data: { state: 'OPEN', bankAccountId: null, changedById: user.id, changedAt: now } });
        await tellOfPayments(tx, user, run, 'PAYMENT_BANK_REFUSED', [{ employeeId: line.employeeId, isHidden: line.employee.payHiddenAt !== null, changes: [{ field: 'amount', to: money(line.amount) }] }], message ?? undefined);
      }
      await tx.hrBankAttempt.update({ where: { id: attempt.id }, data: { state: 'REJECTED', entryId: cut(says.entryId, 100), code: cut(says.code, 40), message, answeredAt: now, nextCheckAt: null } });
    });
    if (done) await this.log(user, done, 'PAYMENT_BANK_REFUSED');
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

  private async markPaid(tx: Tx, user: RequestUser, { attempt, run, line }: At, says: BankSays, withoutBooks: string | null, now: Date): Promise<number> {
    const [today, timeZone] = [await companyToday(tx, attempt.companyId), await companyTimeZone(tx, attempt.companyId)];
    const releasedOn = businessDate(attempt.queuedAt, timeZone);
    const said = says.paidOn ? parseDay(says.paidOn) : today;
    // Between the day of the release and today, whatever the bank writes.
    const paidOn = said < releasedOn ? releasedOn : said > today ? today : said;
    const reference = cut(says.reference ?? says.bankRef, 100) ?? attempt.reference;
    await tx.hrPayment.update({ where: { id: line!.id }, data: { state: 'PAID', how: 'BANK', paidOn, reference, changedById: user.id, changedAt: now } });
    return afterPaid(this, tx, user, run, [line!], {
      how: 'BANK', paidOn, reference, fileId: null, booksAccountId: attempt.booksAccountId, unpaidInBooks: attempt.unpaidInBooks, byBank: true, withoutBooks: withoutBooks !== null,
    }, now);
  }

  /**
   * One change under the lock of the run, once the attempt is still in one of `from`. A second time without the books when they refuse.
   * Answers the run, or null when nothing was done.
   */
  private async apply(attemptId: string, from: readonly HrBankAttemptState[], work: (tx: Tx, at: At, withoutBooks: string | null) => Promise<void>): Promise<PayrollRun | null> {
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
      await work(tx, { attempt, run, line }, withoutBooks);
      return run;
    });
    return go(null).catch((error: unknown) => {
      if (error instanceof BooksRefused) return go(error.message);
      throw error;
    });
  }

  /** As at the payments by hand: never an amount or a name, and nothing of a run of the Owner's. */
  private async log(user: RequestUser, run: PayrollRun, event: string): Promise<void> {
    if (run.ownerOnly) return;
    await this.audit.logRequired({ companyId: run.companyId, userId: user.id, action: 'UPDATE', entityType: 'PAYROLL_PAYMENT', entityId: run.id, newValues: { event, by: 'BANK' } });
  }
}

const notBooked = (why: string | null) => (why === null ? null : `Not entered in the books. Tell your accountant. ${why}`.slice(0, 500));
