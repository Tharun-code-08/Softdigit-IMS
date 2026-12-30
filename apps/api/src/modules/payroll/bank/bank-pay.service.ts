import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { bringCompanyAccounts, loadLinesOf } from '../../employees/account-store';
import { accountOn } from '../../employees/bank-accounts';
import { assertSignedIn } from '../../hr-setup/hr-attendance.guard';
import { refused } from '../../hr-setup/refusals';
import { byName } from '../../hr-setup-list/setup-facts';
import { PayrollBooks } from '../books/payroll-books.service';
import { parseDay } from '../pay-lines';
import { PayrollService } from '../payroll.service';
import { referenceOf, sumOf } from '../payments/payment-lines';
import { assertNotInFile, fileChanges, runOfPayments, isTold, tellOfPayments, WITH_PERSON } from '../payments/payment-store';
import { accountChanged, paymentNotFound, paymentsChanged, totalChanged } from '../payments/refusals';
import { fileLines, RunPaymentsService } from '../payments/run-payments.service';
import { money } from '../statutory/pay-view';
import type { BankAnswerByHandDto, ReleaseToBankDto, RunBankAnswerDataDto } from './bank.dto';
import { BankQueue } from './bank.jobs';
import { BankResults } from './bank-results';
import { BankConnectors } from './banks';
import { assertOwnerPays, firstTime as firstPayment, notConnected, overLimit, atApproval, stillSending } from './refusals';

type Tx = Prisma.TransactionClient;

/** The Owner pays from the company's bank. Nothing here talks to a bank: what is released is written down, and the worker sends it. */
@Injectable()
export class BankPayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly payroll: PayrollService,
    private readonly payments: RunPaymentsService,
    private readonly books: PayrollBooks,
    private readonly connectors: BankConnectors,
    private readonly flags: FeatureFlagsService,
    private readonly results: BankResults,
    private readonly queue: BankQueue,
  ) {}

  /** What the page of a run shows of the bank. */
  async about(user: RequestUser, runId: string): Promise<RunBankAnswerDataDto> {
    const companyId = requireCompanyId(user);
    if (user.role !== 'OWNER' || !(await this.flags.isEnabled(companyId, 'hr-bank-pay'))) return { bank: null };
    return this.prisma.$transaction(async (tx) => {
      const run = await this.payroll.requireRun(tx, user, runId);
      const connection = await tx.hrBankConnection.findUnique({ where: { companyId } });
      if (!connection) return { bank: null };
      const connector = this.connectors.of(connection.bank);
      const open = await tx.hrPayment.findMany({ where: { runId, state: 'OPEN' }, select: { id: true, employeeId: true } });
      const [today, accounts] = [await companyToday(tx, companyId), await loadLinesOf(tx, companyId, open.map(({ employeeId }) => employeeId))];
      const accountOfLine = new Map(open.flatMap(({ id, employeeId }) => {
        const account = accountOn(accounts.get(employeeId) ?? [], 'BANK', today);
        return account ? [[id, account.id] as const] : [];
      }));
      const known = await paidBefore(tx, companyId, [...accountOfLine.values()]);
      return {
        bank: {
          name: connector?.name ?? connection.bank,
          mayPay: !!connector && connection.isOn && connection.testedAt !== null && run.status === 'APPROVED' && !user.apiKeyId && !user.supportSessionId,
          firstTime: [...accountOfLine].filter(([, account]) => !known.has(account)).map(([id]) => id),
        },
      };
    });
  }

  /** Writes down what is to be sent, all of it or nothing. */
  async release(user: RequestUser, runId: string, { payments, expectedTotal, notPaidBy, firstTime, booksAccountId, unpaidInBooks = false }: ReleaseToBankDto): Promise<{ ok: true; sent: number }> {
    assertSignedIn(user);
    assertOwnerPays(user);
    const companyId = requireCompanyId(user);
    await bringCompanyAccounts(this.prisma, companyId, new Date());

    const { sent, told } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await this.payments.approvedRun(tx, user, runId);
      const connection = await tx.hrBankConnection.findUnique({ where: { companyId } });
      if (!connection?.isOn || !connection.testedAt || !this.connectors.of(connection.bank)) throw notConnected();
      const accountSent = new Map(payments.map(({ id, bankAccountId }) => [id.toLowerCase(), bankAccountId.toLowerCase()]));
      const lines = (await this.payments.openPayments(tx, user, run, payments.map(({ id }) => id))).sort((a, b) => byName(a.employee, b.employee));
      const left = assertNotInFile(lines, null, notPaidBy);

      const [today, accounts] = [await companyToday(tx, companyId), await loadLinesOf(tx, companyId, lines.map(({ employeeId }) => employeeId))];
      const inFile = lines.map((line) => ({ line, account: accountOn(accounts.get(line.employeeId) ?? [], 'BANK', today) }));
      const others = inFile.filter(({ line, account }) => account?.id !== accountSent.get(line.id));
      if (others.length) throw accountChanged(others.map(({ line }) => line.employee));
      const total = sumOf(lines);
      if (!total.eq(expectedTotal)) throw totalChanged();
      // Everybody who cannot be paid to the account that counts is named at once, as for a bank file.
      fileLines(run, inFile);

      const known = await paidBefore(tx, companyId, inFile.map(({ account }) => account!.id));
      const checked = new Set(firstTime.map((id) => id.toLowerCase()));
      const unchecked = inFile.filter(({ line, account }) => !known.has(account!.id) && !checked.has(line.id));
      if (unchecked.length) throw firstPayment(unchecked.map(({ line }) => line.employee));
      if ((await releasedThisMonth(tx, companyId, today)).plus(total).gt(connection.monthlyLimit)) throw overLimit();
      // Said now, while the account of the books can still be chosen.
      await this.books.mayPay(tx, run, lines.map(({ id }) => id), { how: 'BANK', paidOn: today, booksAccountId: booksAccountId ?? null, unpaidInBooks });

      const now = new Date();
      const { id: releaseId } = await tx.hrBankRelease.create({ data: { id: randomUUID(), companyId, runId: run.id, bank: connection.bank, releasedById: user.id, releasedAt: now, people: lines.length, total }, select: { id: true } });
      const { month } = runOfPayments(run);
      await tx.hrBankAttempt.createMany({
        data: inFile.map(({ line, account }) => ({
          companyId, releaseId, runId: run.id, paymentId: line.id, employeeId: line.employeeId, reference: referenceOf(line.id, month), bankAccountId: account!.id, amount: line.amount,
          booksAccountId: booksAccountId ?? null, unpaidInBooks, queuedAt: now, nextCheckAt: now,
        })),
      });
      const count = await tx.$executeRaw`
        UPDATE hr_payments p SET state = 'SENT', file_id = NULL, bank_account_id = v.account_id, changed_by_id = ${user.id}::uuid, changed_at = ${now}::timestamptz
        FROM unnest(${lines.map(({ id }) => id)}::uuid[], ${inFile.map(({ account }) => account!.id)}::uuid[]) AS v(id, account_id)
        WHERE p.id = v.id AND p.run_id = ${run.id}::uuid AND p.state = 'OPEN'`;
      if (count !== lines.length) throw paymentsChanged();
      await tellOfPayments(tx, user, run, 'PAYMENT_SENT', lines.map((line) => ({
        employeeId: line.employeeId, isHidden: line.employee.payHiddenAt !== null,
        changes: [{ field: 'amount', to: money(line.amount) }, ...fileChanges('notPaidBy', line.file && left.some(({ id }) => id === line.file!.id) ? [line.file] : [])],
      })));
      return { sent: lines.length, told: isTold(run, lines) };
    });
    if (told) await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'PAYROLL_PAYMENT', entityId: runId, newValues: { event: 'PAYMENT_SENT' } });
    await this.queue.begin();
    return { ok: true, sent };
  }

  /** The Owner says what the bank did, from the bank's own page or statement, when the app cannot find out. */
  async answer(user: RequestUser, paymentId: string, { as, date, reference, reason }: BankAnswerByHandDto): Promise<{ ok: true }> {
    assertSignedIn(user);
    assertOwnerPays(user);
    const companyId = requireCompanyId(user);
    const payment = await this.prisma.hrPayment.findFirst({ where: { id: paymentId, companyId }, include: WITH_PERSON });
    if (!payment) throw paymentNotFound();
    if (payment.state !== 'SENT') throw paymentsChanged();
    const attempt = await this.prisma.hrBankAttempt.findFirst({ where: { companyId, paymentId }, orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }] });
    if (!attempt) throw paymentsChanged();
    // While it is on its way the worker could still send it after this.
    if (attempt.state === 'QUEUED' || attempt.state === 'SENDING') throw stillSending();
    // Whoever approves it at the bank still pays it.
    if (as === 'NOT_PAID' && attempt.state === 'AWAITING_APPROVAL') throw atApproval();

    const now = new Date();
    const [today, timeZone] = [await companyToday(this.prisma, companyId), await companyTimeZone(this.prisma, companyId)];
    const day = parseDay(date);
    if (day > today || day < businessDate(attempt.queuedAt, timeZone)) throw refused('date', 'Choose a day from the day it was sent to today.');
    if (as === 'NOT_PAID' && !reason) throw refused('reason', 'Write how you know that the bank did not pay it.');
    const done = as === 'PAID'
      ? await this.results.paid(attempt.id, user, { paidOn: date, reference: reference || undefined }, ['AT_BANK', 'AWAITING_APPROVAL'], now, true)
      : await this.results.refused(attempt.id, user, { message: reason }, ['AT_BANK'], now, true);
    if (!done) throw paymentsChanged();
    return { ok: true };
  }
}

/** Which of these accounts money has gone to before. */
async function paidBefore(tx: Tx, companyId: string, accountIds: string[]): Promise<Set<string>> {
  if (!accountIds.length) return new Set();
  const rows = await tx.hrPayment.findMany({ where: { companyId, bankAccountId: { in: accountIds }, state: 'PAID', how: 'BANK' }, select: { bankAccountId: true }, distinct: ['bankAccountId'] });
  return new Set(rows.map(({ bankAccountId }) => bankAccountId!));
}

/** What was released in the month of `today` and has not been refused or come back. */
async function releasedThisMonth(tx: Tx, companyId: string, today: Date): Promise<Prisma.Decimal> {
  const since = new Date(today.getTime() - 32 * 86_400_000);
  const [timeZone, rows] = [await companyTimeZone(tx, companyId), await tx.hrBankAttempt.findMany({ where: { companyId, queuedAt: { gte: since }, state: { notIn: ['REJECTED', 'RETURNED'] } }, select: { amount: true, queuedAt: true } })];
  return sumOf(rows.filter(({ queuedAt }) => businessDate(queuedAt, timeZone).getUTCMonth() === today.getUTCMonth()));
}
