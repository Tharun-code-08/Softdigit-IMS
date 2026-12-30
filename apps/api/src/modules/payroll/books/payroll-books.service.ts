import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { type HrPayment, type PayrollRun, Prisma } from '@prisma/client';
import { type Amount, type BooksProblem, type Chosen, type MoneySource, PAYROLL_PORT, type PayrollLine, type PayrollPort } from '../../../common/ledger-port/payroll-port';
import type { RequestUser } from '../../../common/types/request-user';
import { shopOn } from '../../hr-setup/roster-day';
import { inWords, refused } from '../../hr-setup/refusals';
import { formatDay } from '../pay-lines';
import { monthInWords } from '../pay-months';
import { payMonth } from '../month-pay';
import { MOVED, referenceOf } from '../payments/payment-lines';
import { settleRun } from '../dues/due-charge';
import { mustKnowText, PAYMENTS_SHOW, problemText } from './books-text';
import { adminAmount, entryDay, paymentAmounts, rowsOf, salaryAmounts } from './salary-amounts';
import { loadChosen, loadSlips } from './slips.loader';

type Tx = Prisma.TransactionClient;
export type BooksRun = Pick<PayrollRun, 'id' | 'companyId' | 'type' | 'status' | 'ownerOnly' | 'periodYear' | 'periodMonth' | 'entryNo' | 'pfAdmin' | 'bookedOn' | 'bookedPfAdmin' | 'adminShopId' | 'lastDay'>;
/** NO_ENTRY: approved without one, and the books are in use now. */
export type RunBooks = { state: 'NOT_IN_USE' | 'BEFORE_START' | 'WILL_BOOK' | 'BOOKED' | 'NO_ENTRY' | 'NOTHING'; day: string; mustKnow: string | null; /** Without an entry: nobody was paid yet, so sending the run back and approving it again makes one. */ mayApproveAgain: boolean };
export type BooksPoint = { code: BooksProblem['code']; text: string; link: string | null };
type PaidHow = { how: HrPayment['how']; paidOn: Date; reference: string | null; booksAccountId: string | null; unpaidInBooks: boolean };
type Undone = Pick<HrPayment, 'id' | 'employeeId' | 'amount' | 'how' | 'paidOn' | 'booksAccountId'>;

/** More at once would take longer than a transaction may. */
const MOST_AT_ONCE = 200;
const NO_CHOICE: Chosen = { lines: {}, parts: {} };

/**
 * The payroll side of the books. Every writing step belongs into the transaction of the step it is about, after the lock of the run. What
 * the books refuse undoes that step too.
 */
@Injectable()
export class PayrollBooks {
  constructor(@Inject(PAYROLL_PORT) private readonly port: PayrollPort) {}

  /** What happened before the books started stands in their opening balance. */
  async isInBooks(db: Tx, companyId: string, day: Date): Promise<boolean> {
    const books = await this.port.books(db, companyId);
    return books !== null && day >= books.startsOn;
  }

  makeAccounts(tx: Tx, companyId: string, userId: string): Promise<void> {
    return this.port.makeAccounts(tx, companyId, userId);
  }

  /** The rows without an account for the month that ends on this day, by name. `without`: rows that this company does not need. */
  async withoutAccount(db: Tx, companyId: string, lastDay: Date, without: readonly PayrollLine[]): Promise<string[]> {
    if (!(await this.isInBooks(db, companyId, lastDay))) return [];
    const { rows } = await this.port.accountRows(db, companyId, await loadChosen(db, companyId, { onlyInUse: true }));
    return rows.filter(({ row, canPost }) => !canPost && !(without as readonly string[]).includes(row)).map(({ name }) => name);
  }

  /** What has to be put right before the run can get its entry. */
  async points(db: Tx, run: BooksRun): Promise<BooksPoint[]> {
    const day = entryDay(run);
    if (!(await this.isInBooks(db, run.companyId, day))) return [];
    const { amounts, chosen } = await this.factsOf(db, run);
    return (await this.problemsOf(db, run, day, amounts, chosen)).map((problem) => ({ code: problem.code, text: problemText(problem), link: problem.code === 'NO_ACCOUNT' ? '/hr/payroll/setup' : null }));
  }

  async ofRun(db: Tx, run: BooksRun, mayApprove: boolean): Promise<RunBooks> {
    const day = entryDay(run);
    const books = await this.port.books(db, run.companyId);
    const at = (state: RunBooks['state'], mustKnow: string | null = null, mayApproveAgain = false): RunBooks => ({ state, day: formatDay(run.bookedOn ?? day), mustKnow, mayApproveAgain });
    const asksNow = run.status === 'REVIEW' && mayApprove;
    if (!books) return at('NOT_IN_USE');
    if (run.bookedOn) return at('BOOKED');
    const isDone = run.status === 'APPROVED' || run.status === 'PAID';
    if (day < books.startsOn) return isDone ? at('NO_ENTRY') : at('BEFORE_START', asksNow ? await this.paymentsShow(db, run) : null);
    const { slips, amounts } = await this.factsOf(db, run);
    if (!amounts.length) return at('NOTHING');
    if (isDone) return at('NO_ENTRY', null, !(await this.wasPaid(db, run.id, [])));
    return at('WILL_BOOK', asksNow ? await this.mustKnow(db, run, slips) : null);
  }

  /** Keeps the days in each shop with the payslips, books or not. For the review. */
  async freezeShopDays(tx: Tx, run: Pick<PayrollRun, 'id' | 'companyId'>): Promise<void> {
    const slips = await loadSlips(tx, run);
    if (!slips.length) return;
    const [ids, days] = [slips.map(({ id }) => id), slips.map(({ shopDays }) => JSON.stringify(shopDays))];
    await tx.$executeRaw`
      UPDATE payslips p SET shop_days = v.days::jsonb
      FROM unnest(${ids}::uuid[], ${days}::text[]) AS v(id, days)
      WHERE p.id = v.id AND p.run_id = ${run.id}::uuid`;
  }

  /** For the approval, once the run is approved and its admin charge is known. The caller makes payments before. Answers the day of the entry, or null without one. */
  async book(tx: Tx, user: RequestUser, run: BooksRun, knowsBooks: boolean): Promise<Date | null> {
    const { companyId, id: runId } = run;
    const { defaultShopId } = await tx.hrPayroll.findUniqueOrThrow({ where: { companyId }, select: { defaultShopId: true } });
    const booked = { ...run, adminShopId: defaultShopId };
    const isIn = await this.enter(tx, user, booked, knowsBooks);
    await tx.payrollRun.update({ where: { id: runId }, data: { adminShopId: defaultShopId, ...(isIn && { bookedOn: entryDay(run), bookedPfAdmin: run.pfAdmin }) }, select: { id: true } });
    await settleRun(tx, this.port, user.id, run);
    return isIn ? entryDay(run) : null;
  }

  private async enter(tx: Tx, user: RequestUser, run: BooksRun, knowsBooks: boolean): Promise<boolean> {
    const [day, books] = [entryDay(run), await this.port.books(tx, run.companyId)];
    if (!books) return false;
    if (day < books.startsOn) {
      if (!knowsBooks) assertKnown(await this.paymentsShow(tx, run));
      return false;
    }
    const { slips, amounts, chosen } = await this.factsOf(tx, run);
    if (!amounts.length) return false;
    this.assertNone(await this.problemsOf(tx, run, day, amounts, chosen));
    if (!knowsBooks) assertKnown(await this.mustKnow(tx, run, slips));
    return this.port.onRunApproved(tx, { companyId: run.companyId, userId: user.id, runId: run.id, entryNo: run.entryNo, day, month: this.monthOf(run), amounts, chosen });
  }

  /** What goes into the update that sends a run back, because a draft with an entry is refused by the database. */
  sentBack = ({ bookedOn }: Pick<PayrollRun, 'bookedOn'>) =>
    ({ bookedOn: null, bookedPfAdmin: null, adminShopId: null, ...(bookedOn && { entryNo: { increment: 1 } }) }) satisfies Prisma.PayrollRunUncheckedUpdateManyInput;

  /** `run`: as it was before it was sent back. */
  async unbook(tx: Tx, user: RequestUser, run: BooksRun): Promise<void> {
    await tx.payslip.updateMany({ where: { runId: run.id, companyId: run.companyId }, data: { shopDays: Prisma.DbNull } });
    await settleRun(tx, this.port, user.id, run);
    if (!run.bookedOn) return;
    this.assertNone(await this.port.problems(tx, { companyId: run.companyId, day: run.bookedOn, rows: [], chosen: NO_CHOICE }));
    await this.port.onRunSentBack(tx, { companyId: run.companyId, userId: user.id, runId: run.id });
  }

  /** What has to hold before money leaves for these payments, so that it can be said while it can still be chosen. Null: the books take no entry of them. */
  async mayPay(tx: Tx, run: BooksRun, payments: readonly string[], { how, paidOn, booksAccountId, unpaidInBooks }: Omit<PaidHow, 'reference'>) {
    const books = await this.port.books(tx, run.companyId);
    if (!books) return null;
    if (paidOn < books.startsOn) {
      if (run.bookedOn) throw refused('date', `This run stands in the books, and they start on ${inWords(books.startsOn)}. Choose that day or a later one.`);
      return null;
    }
    if (payments.length > MOST_AT_ONCE) throw refused('ids', `Record at most ${MOST_AT_ONCE} people at once.`);
    const account = await this.moneyAccount(tx, run.companyId, how, booksAccountId, 'Choose the account that the money left.');
    if (!run.bookedOn && !unpaidInBooks) {
      const isBefore = entryDay(run) < books.startsOn;
      throw noApprovalEntry(isBefore && run.type, isBefore || (await this.wasPaid(tx, run.id, [...payments])));
    }
    const chosen = await loadChosen(tx, run.companyId);
    this.assertNone(await this.port.problems(tx, { companyId: run.companyId, day: paidOn, rows: ['NET_SALARY'], chosen }));
    return { account, chosen };
  }

  /** Right after the lines of the payments are written. Each payment is an entry of its own, so that one can come back. Answers the name of the account, or null without an entry. */
  async paid(tx: Tx, user: RequestUser, run: BooksRun, payments: readonly Pick<HrPayment, 'id' | 'employeeId' | 'amount'>[], { reference, ...how }: PaidHow): Promise<string | null> {
    const may = await this.mayPay(tx, run, payments.map(({ id }) => id), how);
    if (!may) return null;
    const [{ account: { id: accountId, name }, chosen }, { paidOn }] = [may, how];
    const slips = await loadSlips(tx, run, payments.map(({ employeeId }) => employeeId));
    const month = payMonth(run.periodYear, run.periodMonth).start;
    const moves = payments.map(({ id, employeeId, amount }) => ({
      companyId: run.companyId, userId: user.id, source: 'PAYROLL_PAYMENT' as const, id, out: true, day: paidOn, accountId, reference: reference ?? referenceOf(id, month), text: `Salary for ${this.monthOf(run)}`,
      ...paymentAmounts(slips.filter((slip) => slip.employeeId === employeeId), amount),
    }));
    await this.port.onMoneyMoved(tx, moves, chosen);
    await tx.hrPayment.updateMany({ where: { id: { in: payments.map(({ id }) => id) }, companyId: run.companyId }, data: { booksAccountId: accountId } });
    return name;
  }

  /** `payment`: as it was before. `undoneOn`: the day on which the money was back. */
  async paymentUndone(tx: Tx, user: RequestUser, run: BooksRun, payment: Undone, { as, undoneOn, booksAccountId }: { as: 'CAME_BACK' | 'MISTAKE'; undoneOn: Date; booksAccountId: string | null }): Promise<void> {
    const { companyId } = run;
    const cameBack = as === 'CAME_BACK';
    if (payment.booksAccountId) {
      // Money that never moved leaves nothing behind on any day.
      const day = cameBack ? undoneOn : payment.paidOn!;
      this.assertNone(await this.port.problems(tx, { companyId, day, rows: [], chosen: NO_CHOICE }));
      return this.port.onMoneyUndone(tx, { companyId, userId: user.id, source: 'PAYROLL_PAYMENT', id: payment.id, day });
    }
    if (!cameBack || !(await this.isInBooks(tx, companyId, undoneOn))) return;
    const { id: accountId } = await this.moneyAccount(tx, companyId, payment.how, booksAccountId, 'Choose the account that the money came to.');
    const chosen = await loadChosen(tx, companyId);
    this.assertNone(await this.port.problems(tx, { companyId, day: undoneOn, rows: ['NET_SALARY'], chosen }));
    const reference = referenceOf(payment.id, payMonth(run.periodYear, run.periodMonth).start);
    await this.port.onMoneyMoved(tx, [{
      companyId, userId: user.id, source: 'PAYROLL_PAYMENT', id: payment.id, out: false, day: undoneOn, accountId, reference, text: `Salary for ${this.monthOf(run)} came back`,
      ...paymentAmounts(await loadSlips(tx, run, [payment.employeeId]), payment.amount),
    }], chosen);
    await tx.hrPayment.update({ where: { id: payment.id }, data: { booksAccountId: accountId }, select: { id: true } });
  }

  /**
   * An advance that is given, a due that is paid, or money that comes back outside a run. Answers the account that belongs on the row, or
   * null without an entry. `reference`: the typed one.
   */
  async owedMoved(tx: Tx, user: RequestUser, companyId: string, move: {
    id: string; out: boolean; day: Date; shopId: string; amounts: Amount[]; reference: string | null; text: string; how: HrPayment['how'] | null; booksAccountId: string | null; source?: MoneySource;
  }): Promise<{ id: string; name: string } | null> {
    const { booksAccountId, how, reference, source = 'PAYROLL_ADVANCE', ...money } = move;
    if (!(await this.isInBooks(tx, companyId, move.day))) return null;
    const account = await this.moneyAccount(tx, companyId, how, booksAccountId, move.out ? 'Choose the account that the money left.' : 'Choose the account that the money came to.');
    const chosen = await loadChosen(tx, companyId);
    this.assertNone(await this.port.problems(tx, { companyId, day: move.day, rows: rowsOf(move.amounts.map((amount) => ({ ...amount, of: 'DEDUCTION' as const })), chosen.parts), chosen }));
    await this.port.onMoneyMoved(tx, [{ ...money, companyId, userId: user.id, source, accountId: account.id, reference: reference ?? 'Advance' }], chosen);
    return { id: account.id, name: account.name };
  }

  /** For money that is booked again: the account of the entry before, as it is now. Nobody chooses one, so a refusal names it. */
  async accountAgain(db: Tx, companyId: string, accountId: string): Promise<string> {
    const { id, name } = await this.port.accountNow(db, companyId, accountId);
    if ((await this.port.moneyAccounts(db, companyId)).accounts.some((account) => account.id === id)) return id;
    throw new ConflictException({ message: `${name} takes no entries any more. Ask your accountant to open it again, or enter the advance as a new one.`, code: 'ACCOUNT_CLOSED' });
  }

  /** The home shop of somebody on a day, where money that has nothing to do with a run stands. */
  async shopOn(db: Tx, companyId: string, employeeId: string, day: Date): Promise<string> {
    const { shopId, homeShops } = await db.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { shopId: true, homeShops: { select: { validFrom: true, shopId: true } } } });
    const { defaultShopId } = await db.hrPayroll.findUniqueOrThrow({ where: { companyId }, select: { defaultShopId: true } });
    const shop = shopOn({ homeShops: homeShops.length ? homeShops : [{ validFrom: null, shopId }] }, day) ?? defaultShopId;
    if (!shop) throw new Error('The company has no default shop');
    return shop;
  }

  /** `day`: that of the entry, because it is as if it had never been. Without an entry nothing, whatever month the day is in. */
  async owedUndone(tx: Tx, user: RequestUser, { companyId, id, day, source = 'PAYROLL_ADVANCE' }: { companyId: string; id: string; day: Date; source?: MoneySource }): Promise<void> {
    if (!(await this.port.hasMoneyEntry(tx, { companyId, source, id }))) return;
    this.assertNone(await this.port.problems(tx, { companyId, day, rows: [], chosen: NO_CHOICE }));
    await this.port.onMoneyUndone(tx, { companyId, userId: user.id, source, id, day });
  }

  private monthOf = ({ periodYear, periodMonth }: Pick<PayrollRun, 'periodYear' | 'periodMonth'>) => monthInWords(payMonth(periodYear, periodMonth).start);

  /** The admin charge of a run that is not approved yet is on nobody's account so far, so it stands at the default shop of now. */
  private async factsOf(db: Tx, run: BooksRun) {
    const slips = await loadSlips(db, run);
    const shopId = run.adminShopId ?? (await db.hrPayroll.findUnique({ where: { companyId: run.companyId }, select: { defaultShopId: true } }))?.defaultShopId;
    if (!run.pfAdmin.isZero() && !shopId) throw new Error('The company has no default shop');
    const amounts = [...slips.flatMap(salaryAmounts), ...(shopId ? adminAmount(run.pfAdmin, shopId) : [])];
    return { slips, amounts, chosen: await loadChosen(db, run.companyId) };
  }

  private problemsOf(db: Tx, run: BooksRun, day: Date, amounts: Awaited<ReturnType<PayrollBooks['factsOf']>>['amounts'], chosen: Chosen): Promise<BooksProblem[]> {
    // With an amount of nothing the month may be closed too.
    return amounts.length ? this.port.problems(db, { companyId: run.companyId, day, rows: rowsOf(amounts, chosen.parts), chosen }) : Promise.resolve([]);
  }

  private async mustKnow(db: Tx, run: BooksRun, slips: Awaited<ReturnType<typeof loadSlips>>): Promise<string | null> {
    const people = await db.employee.findMany({ where: { companyId: run.companyId, id: { in: slips.map(({ employeeId }) => employeeId) } }, select: { id: true, name: true } });
    const names = new Map(people.map(({ id, name }) => [id, name]));
    return mustKnowText(run, slips, (id) => names.get(id)!);
  }

  /** A run without an entry of its own, whose payments get one each: whoever approves it has to know that, when some of the pay is hidden. */
  private async paymentsShow(db: Tx, run: BooksRun): Promise<string | null> {
    const isHidden = run.ownerOnly || (await db.payslip.findFirst({ where: { runId: run.id, companyId: run.companyId, net: { gt: 0 }, employee: { payHiddenAt: { not: null } } }, select: { id: true } })) !== null;
    return isHidden ? PAYMENTS_SHOW : null;
  }

  /** Whether money went out by the run before these payments, also when it came back. Then it is not sent back any more. */
  private async wasPaid(db: Tx, runId: string, but: string[]): Promise<boolean> {
    return (await db.hrPayment.findFirst({ where: { runId, id: { notIn: but }, state: { in: [...MOVED] } }, select: { id: true } })) !== null;
  }

  private assertNone([problem]: BooksProblem[]) {
    if (problem) throw new ConflictException({ message: problemText(problem), code: problem.code });
  }

  /** `how` null: any of them, for an advance that nobody has said it of. */
  private async moneyAccount(db: Tx, companyId: string, how: HrPayment['how'] | null, accountId: string | null, whenMissing: string): Promise<{ id: string; name: string }> {
    if (!accountId) throw refused('booksAccountId', whenMissing);
    const account = (await this.port.moneyAccounts(db, companyId)).accounts.find(({ id }) => id === accountId);
    if (!account) throw refused('booksAccountId', 'Choose an account from the list.');
    if (how && (how === 'CASH') !== (account.kind === 'CASH')) throw refused('booksAccountId', how === 'CASH' ? 'Choose a cash account.' : 'Choose a bank account.');
    return account;
  }
}

function assertKnown(mustKnow: string | null) {
  if (mustKnow) throw new ConflictException({ message: `${mustKnow} Load the page again and confirm it.`, code: 'BOOKS_SHOW_PAY' });
}

/** `beforeStart`: the type of a run whose day lies before the books started. `isTooLate`: the run cannot be approved again. */
function noApprovalEntry(beforeStart: PayrollRun['type'] | false, isTooLate: boolean) {
  const THERE = 'Confirm that the unpaid salaries stand there already, under Net Salary Payable. If not,';
  const why = beforeStart ? `${beforeStart === 'LEAVER' ? 'the last working day was' : 'its month ended'} before they started` : 'it was approved before they were in use';
  const message = `The books do not have this run, because ${why}. ${THERE} ${isTooLate ? 'ask your accountant to enter them first' : 'the Owner can send the run back and approve it again'}.`;
  return new ConflictException({ message, code: 'NO_APPROVAL_ENTRY' });
}
