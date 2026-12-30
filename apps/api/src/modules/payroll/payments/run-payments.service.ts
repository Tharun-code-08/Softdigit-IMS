import { createHash, randomUUID } from 'node:crypto';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AuditAction, type HrPaymentState, type PayrollRun, type PayrollRunStatus, Prisma, RoleName } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { lockPeople } from '../../../common/auth/staff-phones';
import { XLSX_TYPE } from '../../../common/spreadsheets/list-file';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { bringCompanyAccounts, loadLinesOf, opener } from '../../employees/account-store';
import { type AccountLine, accountOn } from '../../employees/bank-accounts';
import { type PaymentAction, recordHrChange } from '../../employees/hr-history';
import { assertSignedIn } from '../../hr-setup/hr-attendance.guard';
import { inWords, refused } from '../../hr-setup/refusals';
import { byName, type Named } from '../../hr-setup-list/setup-facts';
import { PayrollBooks } from '../books/payroll-books.service';
import { formatDay, parseDay } from '../pay-lines';
import { PayrollService, runChanges } from '../payroll.service';
import { PayslipFilesQueue } from '../payslips/payslip-files.jobs';
import { releasePayslips, withoutPayslip, withPrinted } from '../payslips/payslip-versions';
import { accountsOn } from '../run/accounts';
import { assertSameLastDay } from '../run/leaver-day';
import { lockRun } from '../run/locks';
import { loadDues } from '../run/pay-day.loader';
import { seesOwnersRuns } from '../run/whose-month';
import { money } from '../statutory/pay-view';
import { bankFile, type FileLine, GENERAL, layoutName, whyNotInFile, wrongCells } from './bank-file';
import { fileNameOf, isMade, lastPayment, LIVE, paidState, referenceOf, sumOf } from './payment-lines';
import { assertNotInFile, fileChanges, type NamedLine, runOfPayments, tellOfPayments, WITH_PERSON } from './payment-store';
import { goneFrom, isTheirs, isWithOwner, readerOf, shownPayment } from './payment-view';
import {
  accountChanged, accountMissing, fileNotReady, filesChanged, ownInFile, ownPayment, paymentNotFound, paymentsChanged, runMoved, runNotFull, totalChanged, withTheOwner,
} from './refusals';
import type { HoldPaymentDto, MakePaymentFileDto, RecordPaymentsDto, ReleasePaymentDto, RunPaymentsDto, UndoPaymentDto } from './run-payments.dto';

type Tx = Prisma.TransactionClient;
type Done = { ok: true };
const DONE: Done = { ok: true };
const CSV_TYPE = 'text/csv; charset=utf-8';

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
const isHidden = ({ employee }: Pick<NamedLine, 'employee'>) => employee.payHiddenAt !== null;
const seesAccounts = (user: RequestUser) => holdsPermission(user.permissions ?? [], 'employee:private');

/** The one step that an address does with one payment. `from`: the state that it needs. */
type Step = { event: PaymentAction; from: HrPaymentState; in: readonly PayrollRunStatus[]; work: (tx: Tx, line: NamedLine, run: PayrollRun) => Promise<void> };

/**
 * Who was paid from an approved run of the new payroll. Nothing here moves money: a bank file is made, and people record what their
 * bank did. It goes on while the new payroll is switched off, because people have to be paid all the same.
 *
 * Every change locks the run first, then the people and then writes the payments (run/locks.ts). In a serializable transaction whoever
 * waited is tried again with what holds then, so that nobody is recorded twice or put into two files without a word.
 */
@Injectable()
export class RunPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly payroll: PayrollService,
    private readonly payslipFiles: PayslipFilesQueue,
    private readonly books: PayrollBooks,
  ) {}

  /** Everything in the answer is of one moment, or a payment could seem to stand in no file. */
  async of(user: RequestUser, runId: string): Promise<RunPaymentsDto> {
    const companyId = requireCompanyId(user);
    return this.prisma.$transaction(async (tx) => {
      const run = await this.fullRunOf(tx, user, runId);
      const all = await tx.hrPayment.findMany({ where: { runId }, include: WITH_PERSON, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      const reader = readerOf(user, run, all);
      const shown = all.filter(({ employee }) => !isPayHiddenFrom(user, employee));
      const files = await tx.hrPaymentFile.findMany({ where: { runId, ...(seesOwnersRuns(user) ? {} : { ownerOnly: false }) }, orderBy: [{ madeAt: 'desc' }, { no: 'desc' }] });
      const hidden = user.role === RoleName.OWNER ? [] : (await tx.employee.findMany({ where: { companyId, payHiddenAt: { not: null } }, select: { id: true } })).map(({ id }) => id);
      // By the payslip and not by the payment, because somebody can have one that pays nothing.
      const withOwner = hidden.length > 0 && (await tx.payslip.findFirst({ where: { runId, employeeId: { in: hidden } }, select: { id: true } })) !== null;

      const made = isMade(run, all);
      const waiting = made && (run.status === 'APPROVED' || run.status === 'PAID') ? await withoutPayslip(tx, user, run) : [];
      const canGet = new Set(await withPrinted(tx, run, waiting.map(({ id }) => id)));
      const unpaid = new Set(all.filter(({ state }) => state === 'OPEN' || state === 'HELD').map(({ employeeId }) => employeeId));

      const [dueOf, timeZone, accounts, makers] = await Promise.all([
        loadDues(tx, companyId, [run]), companyTimeZone(tx, companyId),
        reader.seesAccounts ? loadLinesOf(tx, companyId, shown.map(({ employeeId }) => employeeId)) : new Map<string, AccountLine[]>(),
        tx.user.findMany({ where: { id: { in: files.map(({ madeById }) => madeById) } }, select: { id: true, name: true } }),
      ]);
      const due = dueOf(run);
      const reviewedOn = run.reviewedAt && businessDate(run.reviewedAt, timeZone);
      const today = businessDate(new Date(), timeZone);
      const accountsAbout = (line: NamedLine) => ({
        accounts: accounts.get(line.employeeId) ?? [], today,
        reviewed: run.reviewedAt && reviewedOn ? { at: run.reviewedAt, on: reviewedOn, due: due ?? reviewedOn } : null,
        cameBackFrom: all.filter(({ employeeId, state }) => employeeId === line.employeeId && state === 'CAME_BACK').at(-1)?.bankAccountId ?? null,
      });
      return {
        made, withOwner, payDue: due && formatDay(due), paid: paidState(run, all, shown), total: withOwner ? null : money(sumOf(all.filter(({ state }) => LIVE.includes(state)))),
        mayRecord: reader.mayRecord, mayMakeFile: reader.mayMakeFile, seesAccounts: reader.seesAccounts,
        // The sorting keeps the order of those of one person.
        payments: [...shown].sort((a, b) => byName(a.employee, b.employee)).map((line) => ({ ...shownPayment(line, reader, files, accountsAbout(line)), givesPayslip: line.state === 'OPEN' && canGet.has(line.employeeId) })),
        payslipsLeft: waiting.filter(({ id }) => !unpaid.has(id)).sort(byName),
        files: files.map((file) => {
          const { id, no, ownerOnly, format, employeeIds, total, madeById, madeAt } = file;
          const seen = employeeIds.filter((employeeId) => !hidden.includes(employeeId));
          const isWhole = seen.length === employeeIds.length;
          return {
            id, no, own: ownerOnly, format, people: isWhole ? employeeIds.length : null, total: isWhole ? money(total) : null, 
            // Of the people that this person sees, so that nobody uploads an old file because somebody hidden stands in it.
            gone: goneFrom({ id, employeeIds: seen }, all),
            by: makers.find((maker) => maker.id === madeById)?.name ?? 'A former user', at: madeAt.toISOString(),
          };
        }),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 });
  }

  /** Says how these people were paid, and gives out their payslips that are not given out yet: `released` says how many. The run is paid once nobody is left. */
  async record(user: RequestUser, runId: string, { ids, how, date, reference: typed, fileId: sentFile, notPaidBy, expectedTotal, booksAccountId, unpaidInBooks = false }: RecordPaymentsDto): Promise<Done & { released: number }> {
    assertSignedIn(user);
    const companyId = requireCompanyId(user);
    const [reference, fileId, paidOn] = [typed || null, sentFile?.toLowerCase() ?? null, parseDay(date)];
    if (!reference && how !== 'CASH') throw refused('reference', 'Type the reference: the number from the bank, the UPI app or the cheque.');
    if (fileId && how !== 'BANK') throw refused('fileId', 'Only a bank transfer is paid by a file.');
    const byHand = !fileId && (how === 'BANK' || how === 'UPI') ? how : null;
    // An older server may have changed only the records of people.
    if (byHand) await bringCompanyAccounts(this.prisma, companyId, new Date());

    const { run, lines, released } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await this.approvedRun(tx, user, runId);
      const lines = await this.openPayments(tx, user, run, ids);
      if (lines.some(({ employee }) => isTheirs(user, employee))) throw ownPayment();
      const today = await companyToday(tx, companyId);
      if (paidOn > today) throw refused('date', 'The day cannot be after today.');
      if (fileId && lines.some((line) => line.fileId !== fileId)) throw paymentsChanged();
      assertNotInFile(lines, fileId, notPaidBy);
      if (!sumOf(lines).eq(expectedTotal)) throw totalChanged();

      const now = new Date();
      const count = byHand
        ? await payTo(tx, user, run, await usedAccounts(tx, user, companyId, lines, byHand, paidOn, today), { how: byHand, date, reference: reference!, now })
        : (await tx.hrPayment.updateMany({
          where: { id: { in: ids }, runId, state: 'OPEN', ...(fileId ? { fileId } : {}) },
          data: { state: 'PAID', how, paidOn, reference, changedById: user.id, changedAt: now, ...(fileId ? {} : { fileId: null, bankAccountId: null }) },
        })).count;
      if (count !== lines.length) throw paymentsChanged();

      // Whatever else follows from the payment of these people belongs here: in the same transaction, before the run is closed.
      // A payslip is due with the payment at the latest. One that cannot be given out does not keep anybody from being paid.
      const released = await releasePayslips(tx, user, run, await withPrinted(tx, run, lines.map(({ employeeId }) => employeeId)));
      const account = await this.books.paid(tx, user, run, lines, { how, paidOn, reference, booksAccountId: booksAccountId ?? null, unpaidInBooks });
      await tellOfPayments(tx, user, run, 'PAYMENT_PAID', lines.map((line) => ({
        employeeId: line.employeeId, isHidden: isHidden(line),
        changes: [
          { field: 'amount', to: money(line.amount) }, { field: 'how', to: how }, { field: 'paidOn', to: date }, ...(reference ? [{ field: 'reference', to: reference }] : []), ...(account ? [{ field: 'account', to: account }] : []),
          ...fileChanges(fileId ? 'file' : 'notPaidBy', line.file ? [line.file] : []),
        ],
      })));
      await this.finish(tx, user, run, now);
      return { run, lines, released };
    });
    if (released) await this.payslipFiles.begin();
    if (isTold(run, lines)) await this.log(user, runId, { event: 'PAYMENT_PAID', how });
    return { ...DONE, released };
  }

  /**
   * Makes a bank file for these people. It is sent once and kept nowhere. `no` is the number that the page showed, so a second press, or
   * somebody else in the same moment, never makes a second file.
   */
  async makeFile(user: RequestUser, runId: string, dto: MakePaymentFileDto): Promise<{ name: string; type: string; content: Buffer }> {
    assertSignedIn(user);
    await bringCompanyAccounts(this.prisma, requireCompanyId(user), new Date());
    const write = () => runSerializableTxWithRetry(this.prisma, (tx) => this.writeFile(tx, user, runId, dto));
    // Two at once can have read the same last number. The second time the file of the other one is seen.
    const { run, no, own, content, employeeCode } = await write().catch((error: unknown) => {
      if (isUniqueViolation(error)) return write();
      throw error;
    });
    const { format } = dto;
    // Before the file is handed out. The number of one of the Owner's own would tell others of it.
    if (!own) await this.log(user, runId, { event: 'PAYMENT_FILE_MADE', file: no });
    return { name: fileNameOf(runOfPayments(run), { no, own, format }, employeeCode), type: format === 'xlsx' ? XLSX_TYPE : CSV_TYPE, content };
  }

  /** The money waits until somebody releases it. */
  hold(user: RequestUser, id: string, { reason, notPaidBy }: HoldPaymentDto): Promise<Done> {
    return this.change(user, id, {
      event: 'PAYMENT_HELD', from: 'OPEN', in: ['APPROVED'],
      work: async (tx, line, run) => {
        const left = assertNotInFile([line], null, notPaidBy);
        await tx.hrPayment.update({ where: { id: line.id }, data: { state: 'HELD', reason, fileId: null, bankAccountId: null, changedById: user.id, changedAt: new Date() } });
        await tellOfPayments(tx, user, run, 'PAYMENT_HELD', [about(line, fileChanges('notPaidBy', left))], reason);
      },
    });
  }

  release(user: RequestUser, id: string, { reason }: ReleasePaymentDto): Promise<Done> {
    return this.change(user, id, {
      event: 'PAYMENT_RELEASED', from: 'HELD', in: ['APPROVED'],
      work: async (tx, line, run) => {
        await tx.hrPayment.update({ where: { id: line.id }, data: { state: 'OPEN', reason: null, changedById: user.id, changedAt: new Date() } });
        await tellOfPayments(tx, user, run, 'PAYMENT_RELEASED', [about(line)], reason);
      },
    });
  }

  /** The bank gave the money back, or it was never sent. The person is then to be paid again, by a new payment with a reference of its own. */
  undo(user: RequestUser, id: string, { as, date, reason, booksAccountId }: UndoPaymentDto): Promise<Done> {
    return this.change(user, id, {
      event: as === 'CAME_BACK' ? 'PAYMENT_CAME_BACK' : 'PAYMENT_MISTAKE', from: 'PAID', in: ['APPROVED', 'PAID'],
      work: async (tx, line, run) => {
        const { companyId, employeeId, amount, fileId, bankAccountId } = line;
        const [undoneOn, paidOn, today] = [parseDay(date), line.paidOn!, await companyToday(tx, companyId)];
        if (undoneOn < paidOn || undoneOn > today) throw refused('date', `Choose a day from ${inWords(paidOn)} to today.`);
        const now = new Date();
        const by = { changedById: user.id, changedAt: now };
        await tx.hrPayment.update({ where: { id }, data: { state: as, undoneOn, reason, ...by } });
        // The bank has finished with a payment that came back. After a mistake the file can still be uploaded, so the person still stands in it.
        const stays = as === 'MISTAKE' && fileId ? { fileId, bankAccountId } : {};
        await tx.hrPayment.create({ data: { companyId, runId: run.id, employeeId, amount, ...stays, ...by, createdAt: now } });
        await this.books.paymentUndone(tx, user, run, line, { as, undoneOn, booksAccountId: booksAccountId ?? null });
        if (run.status === 'PAID') {
          await this.payroll.moveRun(tx, companyId, run.id, 'PAID', { status: 'APPROVED', paidById: null, paidAt: null, paymentReference: null, paymentDate: null });
        }
        await tellOfPayments(tx, user, run, as === 'CAME_BACK' ? 'PAYMENT_CAME_BACK' : 'PAYMENT_MISTAKE', [about(line, [{ field: 'undoneOn', to: date }])], reason);
      },
    });
  }

  private async writeFile(tx: Tx, user: RequestUser, runId: string, { format, no, payments, notPaidBy, expectedTotal }: MakePaymentFileDto) {
    const run = await this.approvedRun(tx, user, runId);
    const { companyId } = run;
    const accountSent = new Map(payments.map(({ id, bankAccountId }) => [id.toLowerCase(), bankAccountId.toLowerCase()]));
    const lines = (await this.openPayments(tx, user, run, payments.map(({ id }) => id))).sort((a, b) => byName(a.employee, b.employee));
    if (lines.some(({ employee, fileId }) => fileId && isTheirs(user, employee))) throw ownInFile();
    const own = run.ownerOnly || lines.some(isHidden);
    if (own && !run.ownerOnly && !lines.every(isHidden)) throw refused('payments', 'Make a file of their own for the people whose pay you hid.');

    const { _max } = await tx.hrPaymentFile.aggregate({ where: { runId: run.id, ownerOnly: own }, _max: { no: true } });
    if (no !== (_max.no ?? 0) + 1) throw filesChanged();
    const left = assertNotInFile(lines, null, notPaidBy);

    const [today, accounts] = [await companyToday(tx, companyId), await loadLinesOf(tx, companyId, lines.map(({ employeeId }) => employeeId))];
    const inFile = lines.map((line) => ({ line, account: accountOn(accounts.get(line.employeeId) ?? [], 'BANK', today) }));
    // Whoever makes the file has checked the accounts that the page showed.
    const others = inFile.filter(({ line, account }) => account?.id !== accountSent.get(line.id));
    if (others.length) throw accountChanged(others.map(({ line }) => line.employee));
    const total = sumOf(lines);
    if (!total.eq(expectedTotal)) throw totalChanged();

    const content = bankFile(GENERAL, format, fileLines(run, inFile));
    const now = new Date();
    const { id: fileId } = await tx.hrPaymentFile.create({
      data: {
        id: randomUUID(), companyId, runId: run.id, ownerOnly: own, no, layout: layoutName(GENERAL), format, employeeIds: lines.map(({ employeeId }) => employeeId), total,
        sha256: createHash('sha256').update(content).digest('hex'), madeById: user.id, madeAt: now,
      },
      select: { id: true },
    });
    const count = await tx.$executeRaw`
      UPDATE hr_payments p SET file_id = ${fileId}::uuid, bank_account_id = v.account_id, changed_by_id = ${user.id}::uuid, changed_at = ${now}::timestamptz
      FROM unnest(${lines.map(({ id }) => id)}::uuid[], ${inFile.map(({ account }) => account!.id)}::uuid[]) AS v(id, account_id)
      WHERE p.id = v.id AND p.run_id = ${run.id}::uuid AND p.state = 'OPEN'`;
    if (count !== lines.length) throw paymentsChanged();
    await recordHrChange(tx, user, {
      action: 'PAYMENT_FILE_MADE', runId: run.id, ownerOnly: own, changes: [...fileChanges('file', [{ no, ownerOnly: own }]), { field: 'format', to: format }, ...fileChanges('notPaidBy', left)],
    });
    return { run, no, own, content, employeeCode: run.type === 'LEAVER' ? lines[0].employee.employeeCode : null };
  }

  private async change(user: RequestUser, id: string, { event, from, in: needed, work }: Step): Promise<Done> {
    assertSignedIn(user);
    const companyId = requireCompanyId(user);
    const found = await this.prisma.hrPayment.findFirst({ where: { id, companyId }, select: { runId: true, employeeId: true } });
    if (!found) throw paymentNotFound();
    const { runId, employeeId } = found;
    const { run, line } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      await lockRun(tx, { id: runId, companyId });
      await lockPeople(tx, companyId, [employeeId]);
      const run = await tx.payrollRun.findUnique({ where: { id: runId } });
      const { payHiddenAt } = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { payHiddenAt: true } });
      // Before everything else that could tell of it.
      if (!run || (run.ownerOnly && !seesOwnersRuns(user)) || isPayHiddenFrom(user, { payHiddenAt })) throw paymentNotFound();
      const line = await tx.hrPayment.findUnique({ where: { id }, include: WITH_PERSON });
      if (!line) throw paymentsChanged();
      if (isTheirs(user, line.employee)) throw ownPayment();
      if (isWithOwner(user, line)) throw withTheOwner();
      if (!needed.includes(run.status)) throw runMoved();
      if (line.state !== from) throw paymentsChanged();
      await work(tx, line, run);
      return { run, line };
    });
    if (isTold(run, [line])) await this.log(user, runId, { event });
    return DONE;
  }

  /** The run, once it is one of the new payroll that this person may know of. */
  private async fullRunOf(tx: Tx, user: RequestUser, runId: string): Promise<PayrollRun> {
    const run = await this.payroll.requireRun(tx, user, runId);
    if (run.method !== 'FULL') throw runNotFull();
    return run;
  }

  /** The same with its lock, for a change. */
  private async approvedRun(tx: Tx, user: RequestUser, runId: string): Promise<PayrollRun> {
    await lockRun(tx, { id: runId, companyId: requireCompanyId(user) });
    const run = await this.fullRunOf(tx, user, runId);
    if (run.status !== 'APPROVED') throw runMoved();
    // Once a payment came back the run never goes back to draft, and its pay is still owed as it is.
    if (run.type === 'LEAVER' && !(await tx.hrPayment.findFirst({ where: { runId, state: 'CAME_BACK' }, select: { id: true } }))) await assertSameLastDay(tx, run);
    return run;
  }

  /** These payments with their people locked, once all of them can still be paid. One of somebody whose pay is hidden is answered like one that is gone. */
  private async openPayments(tx: Tx, user: RequestUser, run: PayrollRun, ids: string[]): Promise<NamedLine[]> {
    const lines = await tx.hrPayment.findMany({ where: { id: { in: ids }, runId: run.id }, include: WITH_PERSON, orderBy: { id: 'asc' } });
    if (lines.length !== ids.length || lines.some(({ state, employee }) => state !== 'OPEN' || isPayHiddenFrom(user, employee))) throw paymentsChanged();
    if (lines.some((line) => isWithOwner(user, line))) throw withTheOwner();
    // Whoever enters another account for one of them, or hides the pay, was before this or comes after it.
    await lockPeople(tx, run.companyId, lines.map(({ employeeId }) => employeeId));
    return lines;
  }

  /** The run is paid when nobody is open or held any more, whoever sees them. */
  private async finish(tx: Tx, user: RequestUser, run: PayrollRun, now: Date): Promise<void> {
    if (await tx.hrPayment.findFirst({ where: { runId: run.id, state: { in: ['OPEN', 'HELD', 'SENT'] } }, select: { id: true } })) return;
    const paid = await tx.hrPayment.findMany({ where: { runId: run.id, state: 'PAID' }, select: { paidOn: true, reference: true, employee: { select: { payHiddenAt: true } } } });
    const { paymentDate, paymentReference } = lastPayment(paid);
    await this.payroll.moveRun(tx, run.companyId, run.id, 'APPROVED', { status: 'PAID', paidById: user.id, paidAt: now, paymentDate, paymentReference });
    // Both can be those of somebody whose pay is hidden, also once it is shown again. The run itself has them.
    const isWhole = run.ownerOnly || !paid.some((line) => line.employee.payHiddenAt);
    await recordHrChange(tx, user, {
      action: 'RUN_PAID', runId: run.id, ownerOnly: run.ownerOnly,
      changes: [...runChanges(run, run.netTotal), ...(isWhole ? [...(paymentReference ? [{ field: 'paymentReference', to: paymentReference }] : []), { field: 'paymentDate', to: formatDay(paymentDate) }] : [])],
    });
  }

  /** Never an amount, a reference, a name or how many: people without access to pay read this log. */
  private log(user: RequestUser, runId: string, newValues: { event: PaymentAction; how?: string; file?: number }): Promise<void> {
    return this.audit.logRequired({ companyId: requireCompanyId(user), userId: user.id, action: AuditAction.UPDATE, entityType: 'PAYROLL_PAYMENT', entityId: runId, newValues });
  }
}

const about = (line: NamedLine, more: { field: string; to?: string | null }[] = []) => ({ employeeId: line.employeeId, isHidden: isHidden(line), changes: [{ field: 'amount', to: money(line.amount) }, ...more] });

/** Whether the audit log says anything. Of a run of the Owner's, and of people whose pay is hidden, only the history does. */
const isTold = (run: PayrollRun, lines: readonly NamedLine[]) => !run.ownerOnly && !lines.every(isHidden);

/** The account of each person that a payment by hand went to: that of the day of the payment, or that of today when there was no complete one yet. */
async function usedAccounts(tx: Tx, user: RequestUser, companyId: string, lines: readonly NamedLine[], way: 'BANK' | 'UPI', paidOn: Date, today: Date): Promise<{ id: string; accountId: string }[]> {
  const accounts = await loadLinesOf(tx, companyId, lines.map(({ employeeId }) => employeeId));
  const missing: Named[] = [];
  const used = lines.flatMap(({ id, employeeId, employee }) => {
    const on = (day: Date) => accountsOn(accounts.get(employeeId) ?? [], day).find((account) => account.way === way && (way === 'UPI' || (account.holder && account.sealed && account.ifsc)));
    const account = on(paidOn) ?? on(today);
    if (account) return [{ id, accountId: account.id }];
    missing.push(employee);
    return [];
  });
  if (missing.length) throw accountMissing(missing.sort(byName), way, seesAccounts(user));
  return used;
}

/** Records payments by hand to these accounts. Whoever stood in a file leaves it. Answers how many were still open. */
const payTo = (tx: Tx, user: RequestUser, run: PayrollRun, used: readonly { id: string; accountId: string }[], { how, date, reference, now }: { how: 'BANK' | 'UPI'; date: string; reference: string; now: Date }): Promise<number> =>
  tx.$executeRaw`
    UPDATE hr_payments p SET state = 'PAID', how = ${how}::"HrPaymentHow", paid_on = ${date}::date, reference = ${reference}, file_id = NULL, bank_account_id = v.account_id,
      changed_by_id = ${user.id}::uuid, changed_at = ${now}::timestamptz
    FROM unnest(${used.map(({ id }) => id)}::uuid[], ${used.map(({ accountId }) => accountId)}::uuid[]) AS v(id, account_id)
    WHERE p.id = v.id AND p.run_id = ${run.id}::uuid AND p.state = 'OPEN'`;

/** The lines of a file with the full numbers. Everybody who cannot stand in it is named at once, and then no file is made. */
function fileLines(run: PayrollRun, inFile: readonly { line: NamedLine; account: AccountLine | null }[]): FileLine[] {
  const { month } = runOfPayments(run);
  const wrong: { employeeId: string; name: string; text: string }[] = [];
  const ready: { employee: NamedLine['employee']; row: FileLine }[] = [];
  for (const { line: { id, employee, amount }, account } of inFile) {
    const { id: employeeId, name, employeeCode } = employee;
    const why = whyNotInFile(name, account);
    const number = why ? null : openNumber(run.companyId, employeeId, account!);
    if (number === null) wrong.push({ employeeId, name, text: why ?? `The account number of ${name} cannot be read. Enter the account again.` });
    else ready.push({ employee, row: { name, holder: account!.holder!, account: number, ifsc: account!.ifsc!, amount, reference: referenceOf(id, month), employeeCode } });
  }
  const rows = ready.map(({ row }) => row);
  const cells = wrongCells(GENERAL, rows).map(({ at, text }) => ({ employeeId: ready[at].employee.id, name: ready[at].employee.name, text }));
  if (wrong.length || cells.length) throw fileNotReady([...wrong, ...cells].sort((a, b) => a.name.localeCompare(b.name)));
  return rows;
}

/** Null: the number does not open. Without a key on the server none does, and that is said as such. */
function openNumber(companyId: string, employeeId: string, { sealed }: AccountLine): string | null {
  try {
    return opener({ companyId, employeeId })(sealed!);
  } catch (error) {
    if (error instanceof ServiceUnavailableException) throw error;
    return null;
  }
}
