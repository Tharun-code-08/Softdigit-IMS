import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type HrOwed, type HrOwedKind, type HrOwedPayment, Prisma } from '@prisma/client';
import { assertPayShown } from '../../../common/auth/hidden-pay';
import { HrOffice, type HrRules } from '../../../common/auth/hr-office.service';
import { lockEmployee } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { changedFields, type HrChange, type OwedAction, recordHrChange } from '../../employees/hr-history';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { assertUnchanged } from '../../hr-setup/changed-meanwhile';
import { inWords, refused } from '../../hr-setup/refusals';
import { PayrollBooks } from '../books/payroll-books.service';
import { owedAmounts } from '../books/salary-amounts';
import { monthOfRun } from '../month/month-now';
import { pricedLines } from '../pay-amounts';
import { kindMissing } from '../pay-line-writes';
import { formatDay, parseDay } from '../pay-lines';
import { monthInWords, monthStart, monthText } from '../pay-months';
import { firstPayMonth } from '../setup/setup.loader';
import { loadCoverFacts } from '../statutory/cover-facts';
import { later, rupees } from '../statutory/covers';
import { dayHere, money } from '../statutory/pay-view';
import { countedMonth, withoutKind } from '../statutory/wages';
import { type Limits, mostAdvance, mostCut, planMonths, wrongPlan } from './advance-plan';
import type { AdvanceLimitsDto, ChangeAdvanceDto, CloseOwedDto, GiveAdvanceDto, OwedDto, OwedQuery, PayBackDto } from './advances.dto';
import { inList, isClosing, isOwedToldTo, leftOf, loadOpenMonths, openMonthsFrom, OWED_ROW, type OwedRow, shownOwed, takenInReview } from './advances.view';

type Tx = Prisma.TransactionClient;
type Step = { tx: Tx; companyId: string; row: OwedRow; left: Prisma.Decimal; today: Date };
/** The months of a plan that no run holds, also those after a last working day: whoever leaves owes the rest all the same. */
const notHeld = (firstCut: Date, limits: Limits, isHeld: (month: Date) => boolean) => planMonths(firstCut, firstCut, limits).filter((month) => !isHeld(month));
type Done = { action: OwedAction; changes: HrChange[]; reason?: string } | null;

const notThere = () => new NotFoundException('This was not found. Load the page again.');
const conflict = (code: string, message: string) => new ConflictException({ message, code });
const keyUsed = () => conflict('KEY_USED', 'This was sent before with other content.');
const notStarted = () => conflict('NOT_STARTED', 'The new payroll has not been started.');
const nothingLeft = () => conflict('NOTHING_LEFT', 'Nothing is left of this.');
const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
/** Somebody sent the same in the same moment, and was first. The second time their row is seen, and the answer says so. */
const onceMore = <T>(write: () => Promise<T>): Promise<T> => write().catch((error: unknown) => {
  if (isUniqueViolation(error)) return write();
  throw error;
});

/** Never a name: whoever can open the books reads it. */
const BACK_TEXT: Record<HrOwedKind, string> = { ADVANCE: 'Advance paid back', OVERPAID: 'Overpaid pay paid back', OTHER: 'Deduction paid back' };
const accountChange = (account: { name: string } | null): HrChange[] => (account ? [{ field: 'account', to: account.name }] : []);

/** How the history names a debt. */
const about = ({ kind, month, component }: OwedRow): HrChange[] => [{ field: 'what', to: component?.name ?? kind }, ...(month ? [{ field: 'month', to: monthText(month) }] : [])];

/** Advances, and what else people owe: giving, the plan, what comes back outside payroll, and closing. The runs take the rest. No money moves here. */
@Injectable()
export class AdvancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly books: PayrollBooks,
  ) {}

  async list(user: RequestUser, { show = 'open', employeeId }: OwedQuery): Promise<OwedDto[]> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const rows = await this.prisma.hrOwed.findMany({ where: { companyId, employeeId }, include: OWED_ROW });
    const told = rows.filter((row) => isOwedToldTo(user, row) && (show === 'all' || leftOf(row).gt(0)));
    return (await shownOwed(this.prisma, user, rules, companyId, told, await companyToday(this.prisma, companyId))).sort(inList);
  }

  async limits(user: RequestUser, employeeId: string, givenOn: string): Promise<AdvanceLimitsDto> {
    const companyId = requireCompanyId(user);
    const person = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { payHiddenAt: true } });
    if (!person) throw new NotFoundException('Employee not found');
    assertPayShown(user, person);
    const day = parseDay(givenOn);
    const { firstMonth, fullMonth, open, limits, firstCuts } = await limitsOf(this.prisma, companyId, employeeId, day, await companyToday(this.prisma, companyId));
    return { fullMonth: money(fullMonth), open: money(open), most: money(mostAdvance(fullMonth, open, limits)), mostCut: money(mostCut(fullMonth, limits)), cuts: limits.cuts, firstCuts: firstCuts.map(monthText), inBooks: day >= firstMonth && (await this.books.isInBooks(this.prisma, companyId, day)) };
  }

  /** Records an advance. The same key again writes nothing, and gets the same answer. */
  async give(user: RequestUser, dto: GiveAdvanceDto): Promise<OwedDto> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const { employeeId, key, reason } = dto;
    const sent = { employeeId, amount: new Prisma.Decimal(dto.amount), givenOn: parseDay(dto.givenOn), monthlyCut: new Prisma.Decimal(dto.monthlyCut), firstCut: monthStart(dto.firstCut), reason };
    const { id, isNew, ownerOnly } = await onceMore(() => runSerializableTxWithRetry(this.prisma, async (tx) => {
      const person = await lockEmployee(tx, companyId, employeeId);
      if (!person) throw new NotFoundException('Employee not found');
      assertPayShown(user, person);
      rules.assertNotOwn(person);
      const before = await tx.hrOwed.findUnique({ where: { companyId_key: { companyId, key } } });
      if (before) {
        // The cut can have changed since. The first month of it never does.
        const isSamePlan = before.firstCut!.getTime() === sent.firstCut.getTime() && (before.version > 1 || before.monthlyCut!.eq(sent.monthlyCut));
        const isSame = isSamePlan && before.employeeId === employeeId && before.amount.eq(sent.amount) && before.givenOn!.getTime() === sent.givenOn.getTime() && before.reason === reason && (!before.booksAccountId || before.booksAccountId === dto.booksAccountId);
        if (!isSame) throw keyUsed();
        return { id: before.id, isNew: false, ownerOnly: false };
      }
      const today = await companyToday(tx, companyId);
      if (sent.givenOn > today) throw refused('givenOn', 'Choose today or an earlier day.');
      const { firstMonth, fullMonth, open, limits, firstCuts, joiningDate, isHeld } = await limitsOf(tx, companyId, employeeId, sent.givenOn, today);
      if (joiningDate && sent.givenOn < joiningDate) throw refused('givenOn', `${person.name} joined on ${inWords(joiningDate)}. Choose that day or a later one.`);
      const most = mostAdvance(fullMonth, open, limits);
      if (sent.amount.gt(most)) throw refused('amount', `At most ${rupees(most)}: all open advances together may be two months of pay.`);
      if (!firstCuts.some((month) => month.getTime() === sent.firstCut.getTime())) throw refused('firstCut', 'Choose the month from the list.');
      const wrong = wrongPlan({ left: sent.amount, cut: sent.monthlyCut, months: notHeld(sent.firstCut, limits, isHeld), skipped: [], before: null }, fullMonth, limits);
      if (wrong) throw refused(wrong.field, wrong.text);
      const row = await tx.hrOwed.create({ data: { ...sent, companyId, key, kind: 'ADVANCE', madeById: user.id, madeAt: new Date() }, select: { id: true } });
      // One from before the new payroll was booked by hand.
      const account = sent.givenOn >= firstMonth ? await this.enterGiven(tx, user, { ...sent, id: row.id, companyId, booksAccountId: dto.booksAccountId ?? null }) : null;
      if (account) await tx.hrOwed.update({ where: { id: row.id }, data: { booksAccountId: account.id }, select: { id: true } });
      const isHidden = person.payHiddenAt !== null;
      await recordHrChange(tx, user, {
        action: 'PAY_ADVANCE_GIVEN', employeeId, reason, ownerOnly: isHidden,
        changes: [{ field: 'amount', to: money(sent.amount) }, { field: 'givenOn', to: dto.givenOn }, { field: 'monthlyCut', to: money(sent.monthlyCut) }, { field: 'firstCut', to: dto.firstCut }, ...accountChange(account)],
      });
      return { id: row.id, isNew: true, ownerOnly: isHidden };
    }));
    if (isNew && !ownerOnly) await this.log(user, 'PAY_ADVANCE_GIVEN', id);
    return this.one(user, rules, id);
  }

  /** Another cut, or other months in which nothing is taken. What stays as it was is not asked again. */
  change(user: RequestUser, id: string, { monthlyCut, skipped: sentMonths, reason, version }: ChangeAdvanceDto): Promise<OwedDto> {
    return this.write(user, id, async ({ tx, companyId, row, left, today }) => {
      if (row.kind !== 'ADVANCE') throw conflict('NOT_AN_ADVANCE', 'Only an advance has a plan.');
      await assertUnchanged(tx, version, { version: row.version, changedById: row.changedById ?? row.madeById, changedAt: row.changedAt ?? row.madeAt });
      if (left.lte(0)) throw nothingLeft();
      const [cut, firstCut, skipped] = [new Prisma.Decimal(monthlyCut), row.firstCut!, sentMonths.map(monthStart).sort((a, b) => a.getTime() - b.getTime())];
      const before = { cut: row.monthlyCut!, skipped: row.skipped };
      const { limits, firstMonth, fullMonth } = await payLimits(tx, companyId, row.employeeId, today, !cut.eq(before.cut));
      const { isOpen, isHeld } = await loadOpenMonths(tx, companyId, [row.employee], firstMonth);
      const open = planMonths(firstCut, firstCut, limits).filter((month) => isOpen(row.employeeId, month));
      const isIn = (months: readonly Date[], month: Date) => months.some((one) => one.getTime() === month.getTime());
      // A month that is paid already stays as it is. Only a month that is still ahead can change.
      const changed = [...skipped.filter((month) => !isIn(before.skipped, month)), ...before.skipped.filter((month) => !isIn(skipped, month))];
      if (changed.some((month) => !isIn(open, month))) throw refused('skipped', 'Choose months from the list: one that is paid already cannot change.');
      const wrong = wrongPlan({ left, cut, months: notHeld(firstCut, limits, (month) => isHeld(row.employeeId, month)), skipped, before }, fullMonth, limits);
      if (wrong) throw refused(wrong.field, wrong.text);

      const listOf = (months: readonly Date[]) => [...months].sort((a, b) => a.getTime() - b.getTime()).map(monthText).join(', ') || null;
      const changes = changedFields({ monthlyCut: money(before.cut), skipped: listOf(before.skipped) }, { monthlyCut: money(cut), skipped: listOf(skipped) }, ['monthlyCut', 'skipped']);
      if (!changes.length) return null;
      await tx.hrOwed.update({ where: { id }, data: { monthlyCut: cut, skipped, version: { increment: 1 }, changedById: user.id, changedAt: new Date() }, select: { id: true } });
      return { action: 'PAY_ADVANCE_CHANGED', changes, reason };
    });
  }

  /** Records money that came back outside payroll. */
  payBack(user: RequestUser, id: string, dto: PayBackDto): Promise<OwedDto> {
    const { how, key } = dto;
    const [amount, paidOn, reference] = [new Prisma.Decimal(dto.amount), parseDay(dto.paidOn), how === 'CASH' ? null : dto.reference || null];
    if (how !== 'CASH' && !reference) throw refused('reference', 'Type the number of the transfer or the cheque.');
    return this.write(user, id, async (step) => {
      const { tx, row, left, today } = step;
      if (await isStored(step, key, (one) => one.how === how && one.amount.eq(amount) && one.paidOn.getTime() === paidOn.getTime() && one.reference === reference && (!one.booksAccountId || one.booksAccountId === dto.booksAccountId))) return null;
      assertRunApproved(row);
      if (left.lte(0)) throw nothingLeft();
      if (amount.gt(left)) throw refused('amount', `At most ${rupees(left)} is left.`);
      if (paidOn > today) throw refused('paidOn', 'Choose today or an earlier day.');
      const since = row.givenOn ?? businessDate(row.madeAt, await companyTimeZone(tx, step.companyId));
      if (paidOn < since) throw refused('paidOn', `This is owed since ${inWords(since)}. Choose that day or a later one.`);
      const { id: paymentId } = await tx.hrOwedPayment.create({ data: { ...entered(step, user), how, amount, paidOn, reference, key }, select: { id: true } });
      const account = await this.enter(tx, user, row, {
        id: paymentId, out: false, day: paidOn, amount, reference: reference ?? (row.kind === 'ADVANCE' ? 'Advance' : 'Paid back'), text: BACK_TEXT[row.kind], how, booksAccountId: dto.booksAccountId ?? null,
      });
      if (account) await tx.hrOwedPayment.update({ where: { id: paymentId }, data: { booksAccountId: account.id }, select: { id: true } });
      return { action: 'PAY_OWED_PAID_BACK', changes: [...about(row), { field: 'amount', to: money(amount) }, { field: 'day', to: dto.paidOn }, { field: 'how', to: how }, ...accountChange(account)] };
    });
  }

  /** Gives up the rest, or says that an advance was entered by mistake. Both can be taken back. */
  close(user: RequestUser, id: string, { as: how, reason, key, left: shown }: CloseOwedDto): Promise<OwedDto> {
    return this.write(user, id, async (step) => {
      const { tx, row, left, today } = step;
      if (await isStored(step, key, (one) => one.how === how && one.reason === reason)) return null;
      assertRunApproved(row);
      if (how === 'MISTAKE' && (row.kind !== 'ADVANCE' || !left.eq(row.amount))) {
        throw conflict('ALREADY_USED', row.kind === 'ADVANCE' ? (takenInReview(user, row) ?? 'Something was taken for this advance already. Give up the rest instead.') : 'This comes from a run, so it was not entered by mistake. Give up the rest instead.');
      }
      if (left.lte(0)) throw nothingLeft();
      if (how === 'GIVEN_UP' && !left.eq(shown!)) throw conflict('CHANGED_MEANWHILE', 'Something was taken or paid back meanwhile. Look at it once more.');
      await tx.hrOwedPayment.create({ data: { ...entered(step, user), how, amount: left, paidOn: today, reason, key } });
      // Money that never left leaves nothing behind. What is given up stays in the books, until the accountant says what it was.
      if (how === 'MISTAKE') await this.books.owedUndone(tx, user, { companyId: step.companyId, id: row.id, day: row.givenOn! });
      return { action: 'PAY_OWED_CLOSED', reason, changes: [...about(row), { field: 'amount', to: money(left) }, { field: 'day', to: formatDay(today) }, { field: 'how', to: how }] };
    });
  }

  /** Takes back a payment or a closing. Nothing is deleted. A closed advance opens again only within the limit when another one was given or opened again since. */
  takeBack(user: RequestUser, id: string, paymentId: string, reason: string): Promise<OwedDto> {
    return this.write(user, id, async ({ tx, companyId, row, today }) => {
      const payment = row.payments.find((one) => one.id === paymentId);
      if (!payment) throw notThere();
      if (payment.takenBackAt) return null;
      if (row.kind === 'ADVANCE' && isClosing(payment.how)) await assertFitsAgain(tx, companyId, row, payment, today);
      await tx.hrOwedPayment.update({ where: { id: paymentId }, data: { takenBackById: user.id, takenBackAt: new Date(), takenBackReason: reason }, select: { id: true } });
      const { amount, paidOn, how } = payment;
      if (!isClosing(how)) await this.books.owedUndone(tx, user, { companyId, id: paymentId, day: paidOn });
      // It was given after all, from the same account.
      if (how === 'MISTAKE' && row.booksAccountId) {
        const account = await this.enterGiven(tx, user, { ...row, givenOn: row.givenOn!, booksAccountId: await this.books.accountAgain(tx, companyId, row.booksAccountId) });
        if (account) await tx.hrOwed.update({ where: { id: row.id }, data: { booksAccountId: account.id }, select: { id: true } });
      }
      return { action: 'PAY_OWED_TAKEN_BACK', reason, changes: [...about(row), { field: 'amount', from: money(amount) }, { field: 'day', from: formatDay(paidOn) }, { field: 'how', from: how }] };
    });
  }

  /** An advance leaves the bank or the cash box, and stands with the person until it is taken. */
  private enterGiven(tx: Tx, user: RequestUser, { id, companyId, employeeId, givenOn, amount, booksAccountId }: Pick<HrOwed, 'id' | 'companyId' | 'employeeId' | 'amount' | 'booksAccountId'> & { givenOn: Date }) {
    const advance = { kind: 'ADVANCE' as const, companyId, employeeId, componentId: null, parts: null };
    return this.enter(tx, user, advance, { id, out: true, day: givenOn, amount, reference: 'Advance', text: 'Advance to staff', how: null, booksAccountId });
  }

  /** Money that moves outside a run stands at the home shop of its day. Answers the account, or null without an entry. */
  private async enter(tx: Tx, user: RequestUser, debt: Pick<HrOwed, 'kind' | 'companyId' | 'employeeId' | 'componentId' | 'parts'>, { amount, ...move }: Omit<Parameters<PayrollBooks['owedMoved']>[3], 'shopId' | 'amounts'> & { amount: Prisma.Decimal }) {
    const { companyId, employeeId } = debt;
    if (!(await this.books.isInBooks(tx, companyId, move.day))) return null;
    const shopId = await this.books.shopOn(tx, companyId, employeeId, move.day);
    return this.books.owedMoved(tx, user, companyId, { ...move, shopId, amounts: owedAmounts(debt, amount, shopId) });
  }

  /**
   * Every write about a debt that is there: the person is locked first and then the debt, as a run does it. In a serializable transaction
   * a run that takes some of it in the same moment and this one see each other, or one of them is tried again.
   */
  private async write(user: RequestUser, id: string, work: (step: Step) => Promise<Done>): Promise<OwedDto> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const done = await onceMore(() => runSerializableTxWithRetry(this.prisma, async (tx) => {
      const found = await tx.hrOwed.findFirst({ where: { id, companyId }, select: { employeeId: true } });
      const person = found && (await lockEmployee(tx, companyId, found.employeeId));
      // Gone when its run was sent back in the meantime.
      const [locked] = person ? await tx.$queryRaw<{ id: string }[]>`SELECT id FROM hr_owed WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE` : [];
      if (!person || !locked) throw notThere();
      const row = await tx.hrOwed.findUniqueOrThrow({ where: { id }, include: OWED_ROW });
      if (!isOwedToldTo(user, row)) throw notThere();
      rules.assertNotOwn(person);
      // The payroll of before takes what is owed by itself then, and the next start would take it once more.
      if (!(await firstPayMonth(tx, companyId))) throw notStarted();
      const change = await work({ tx, companyId, row, left: leftOf(row), today: await companyToday(tx, companyId) });
      if (!change) return null;
      const ownerOnly = person.payHiddenAt !== null || !!row.run?.ownerOnly;
      await recordHrChange(tx, user, { ...change, employeeId: row.employeeId, ownerOnly });
      return { action: change.action, ownerOnly };
    }));
    if (done && !done.ownerOnly) await this.log(user, done.action, id);
    return this.one(user, rules, id);
  }

  private async one(user: RequestUser, rules: HrRules, id: string): Promise<OwedDto> {
    const companyId = requireCompanyId(user);
    const row = await this.prisma.hrOwed.findFirst({ where: { id, companyId }, include: OWED_ROW });
    if (!row || !isOwedToldTo(user, row)) throw notThere();
    return (await shownOwed(this.prisma, user, rules, companyId, [row], await companyToday(this.prisma, companyId)))[0];
  }

  /** Never an amount: people without access to pay read this log. Of somebody whose pay is hidden it has no line at all. */
  private log(user: RequestUser, event: OwedAction, entityId: string) {
    return this.audit.logTenant(user, { action: event === 'PAY_ADVANCE_GIVEN' ? AuditAction.CREATE : AuditAction.UPDATE, entityType: 'PAYROLL_OWED', entityId, newValues: { event } });
  }
}

const entered = ({ companyId, row }: Step, user: RequestUser) => ({ companyId, owedId: row.id, enteredById: user.id, enteredAt: new Date() });

/** Whether the same request was stored before. The key with something else is refused. */
async function isStored({ tx, companyId, row }: Step, key: string, isSame: (stored: HrOwedPayment) => boolean): Promise<boolean> {
  const stored = await tx.hrOwedPayment.findUnique({ where: { companyId_key: { companyId, key } } });
  if (!stored) return false;
  if (stored.owedId !== row.id || !isSame(stored)) throw keyUsed();
  return true;
}

/** What a run found is only certain once somebody has said yes to it. */
function assertRunApproved({ run }: OwedRow): void {
  if (run?.status === 'REVIEW') throw conflict('RUN_NOT_APPROVED', `The run for ${monthInWords(monthOfRun(run).start)} is in review. Approve it first.`);
}

/** What the law allows for a person now. `isNeeded`: without it nobody has to know the pay. */
async function payLimits(db: Tx, companyId: string, employeeId: string, today: Date, isNeeded: boolean) {
  const { company, people: [person] } = await loadCoverFacts(db, companyId, [employeeId]);
  const { firstMonth, law, parts } = company;
  if (!firstMonth) throw notStarted();
  const limits: Limits = lawOn(law, 'ADVANCE_LIMITS', TAMIL_NADU, today)!;
  const [lines, day] = [pricedLines(person.entries), dayHere(person, today)];
  const fullMonth = countedMonth(lines, parts, day);
  if (fullMonth === null && isNeeded) {
    const [part] = withoutKind(lines, parts, day);
    if (part) throw kindMissing(part);
    throw conflict('NO_PAY', `No pay is set for ${person.name}, so nobody can say how much an advance may be.`);
  }
  return { limits, firstMonth, person, fullMonth: fullMonth ?? new Prisma.Decimal(0) };
}

/** Unless another advance was given or opened again since the closing, everything is only as it was before, whatever the pay is now. */
async function assertFitsAgain(tx: Tx, companyId: string, { employeeId, employee }: OwedRow, { amount, enteredAt }: HrOwedPayment, today: Date) {
  const advances = await tx.hrOwed.findMany({ where: { companyId, employeeId, kind: 'ADVANCE' }, include: OWED_ROW });
  const isNewSince = ({ madeAt, payments }: OwedRow) => madeAt > enteredAt || payments.some(({ takenBackAt }) => !!takenBackAt && takenBackAt > enteredAt);
  if (!advances.some((one) => leftOf(one).gt(0) && isNewSince(one))) return;
  const { fullMonth, limits } = await payLimits(tx, companyId, employeeId, today, true);
  const open = advances.reduce((sum, one) => sum.plus(leftOf(one)), amount);
  const most = mostAdvance(fullMonth, new Prisma.Decimal(0), limits);
  if (open.lte(most)) return;
  throw conflict('OVER_THE_LIMIT', `${employee.name} has another open advance since then. With this one open again it would be ${rupees(open)} together, and at most ${rupees(most)} may be open.`);
}

/** `firstCuts`: the first month that is not paid yet and not before the day, and the one after it. */
async function limitsOf(db: Tx, companyId: string, employeeId: string, givenOn: Date, today: Date) {
  const { limits, firstMonth, person, fullMonth } = await payLimits(db, companyId, employeeId, today, true);
  const rows = await db.hrOwed.findMany({ where: { companyId, employeeId, kind: 'ADVANCE' }, include: OWED_ROW });
  const facts = await db.employee.findUniqueOrThrow({ where: { id: employeeId }, select: OWED_ROW.employee.select });
  const { isOpen, isHeld } = await loadOpenMonths(db, companyId, [facts], firstMonth);
  return {
    firstMonth, limits, isHeld: (month: Date) => isHeld(employeeId, month), fullMonth, joiningDate: person.joiningDate, open: rows.reduce((sum, row) => sum.plus(leftOf(row)), new Prisma.Decimal(0)),
    firstCuts: openMonthsFrom(isOpen, employeeId, later(firstMonth, givenOn), today, 2),
  };
}
