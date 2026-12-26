import { Injectable } from '@nestjs/common';
import { type HrDueFile, type HrDueKind, type HrDuePayment, Prisma, RoleName } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { type HrChange, type PayDueAction, recordHrChange } from '../../employees/hr-history';
import { assertUnchanged } from '../../hr-setup/changed-meanwhile';
import { refused } from '../../hr-setup/refusals';
import { formatDay, parseDay } from '../pay-lines';
import { monthInWords, monthText } from '../pay-months';
import { lockCharge } from '../run/locks';
import { groupBy } from '../run-staff';
import { money } from '../statutory/pay-view';
import { type FiledPerson, openForFile, pfByPerson, type PfPart, stateOf, totalOf } from './due-amounts';
import { accountName, DueBooks, isNewerInBooks } from './due-books';
import { type Due, dueId, dueOfId, named, salaryMonthsOf } from './due-kinds';
import { challanTwice, keyUsed, noDue, noPayment, ownersDue, ownersPayments, runSentBack, sayWhose } from './due-refusals';
import { asksWhose, type DueFacts, factsFor, holdsOwnersPay, inOrder, isFromBefore, isOwnersPayment, lastDaysOf, linesOf, type LoadedDues, paymentsFor, takenBefore } from './due-rules';
import { APPROVED, loadDues } from './dues.loader';
import type { DueDto, DueFileDto, DuePaymentDto, MoveDueDto, OpenFileDto, PayDueDto } from './dues.dto';

type Tx = Prisma.TransactionClient;
const isOwner = ({ role }: RequestUser) => role === RoleName.OWNER;
const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
export const filedIn = ({ people }: Pick<HrDueFile, 'people'>) => people as unknown as FiledPerson[];

/**
 * What the company owes to the state for its pay: PF and ESI, professional tax, the welfare fund and income tax, and what was paid. The amounts come from the payslips each time.
 * While somebody of a month is in the Owner's run, only the Owner sees and enters payments: they tell what the whole amount is. A
 * payment that was entered before somebody was hidden stays with the Owner too, whoever is in the run by now, and so does one of
 * which the Owner says that it holds hidden pay.
 * A run can be sent back after its due was paid or filed. The month stays in the list then, so that no challan is lost.
 */
@Injectable()
export class DuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly books: DueBooks,
  ) {}

  async list(user: RequestUser): Promise<DueDto[]> {
    const companyId = requireCompanyId(user);
    const today = await companyToday(this.prisma, companyId);
    const loaded = await loadDues(this.prisma, companyId, today);
    return inOrder(await this.shown(user, companyId, loaded, [...loaded.dues.values()].map(({ due }) => due), today), today);
  }

  /** The last day, which an authority sometimes moves. */
  async move(user: RequestUser, id: string, { dueOn, reason, version }: MoveDueDto): Promise<DueDto> {
    const { companyId, due, loaded, facts, today } = await this.open(user, id);
    // Others read the line when the due is there for them, and then with the day by the law that they see.
    const seen = factsFor(false, loaded, id);
    if (dueOn && dueOn <= formatDay(due.month.end)) throw refused('dueOn', `Choose a day after ${monthInWords(due.period)}.`);
    const place = { companyId, kind: due.kind, period: due.period };
    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const before = await tx.hrDue.findUnique({ where: { companyId_kind_period: place } });
      await assertUnchanged(tx, version, before);
      const payments = await tx.hrDuePayment.findMany({ where: place });
      const law = lastDaysOf(seen ?? facts, loaded, paymentsFor(!seen, payments, seen ?? facts, loaded).paid).byLaw;
      const next = { dueOn: dueOn ? parseDay(dueOn) : null, reason, version: (before?.version ?? 0) + 1, changedById: user.id, changedAt: new Date() };
      await tx.hrDue.upsert({ where: { companyId_kind_period: place }, create: { ...place, ...next }, update: next });
      const day = (moved: Date | null | undefined) => (moved ?? law ? formatDay((moved ?? law)!) : null);
      await recordHrChange(tx, user, { action: 'PAY_DUE_MOVED', reason, ownerOnly: !seen, changes: [...named(due), { field: 'dueOn', from: day(before?.dueOn), to: day(next.dueOn) }] });
    });
    return this.one(user, companyId, due, today);
  }

  /** One challan. The same key again adds nothing. */
  async pay(user: RequestUser, id: string, dto: PayDueDto): Promise<DueDto> {
    const { companyId, due, today } = await this.open(user, id);
    const [amount, interest, fee] = [dto.amount, dto.interest ?? '0', dto.fee ?? '0'].map((text) => new Prisma.Decimal(text));
    if (amount.plus(interest).plus(fee).isZero()) throw refused('amount', 'Type what was paid.');
    const paidOn = parseDay(dto.paidOn);
    if (paidOn > today) throw refused('paidOn', 'The day of the payment cannot be after today.');
    if (paidOn <= due.month.start) throw refused('paidOn', `Choose a day after the beginning of ${monthInWords(due.period)}.`);
    const sent = { kind: due.kind, period: due.period, paidOn, amount, interest, fee, challan: dto.challan };
    const write = () => runSerializableTxWithRetry(this.prisma, async (tx) => {
      const { loaded, facts } = await this.ownersNow(tx, user, companyId, due, today);
      const isAsked = asksWhose(isOwner(user), facts, loaded);
      const before = await tx.hrDuePayment.findUnique({ where: { companyId_key: { companyId, key: dto.key } } });
      if (before) {
        if (contentOf(before) !== contentOf(sent) || (before.booksAccountId && before.booksAccountId !== dto.booksAccountId) || (isAsked && before.ownerOnly !== dto.holdsHidden)) throw keyUsed();
        return;
      }
      if (!(await this.knowsPayments(tx, user, companyId, loaded, facts))) throw ownersPayments();
      if (facts.waits) throw runSentBack();
      if (await tx.hrDuePayment.findFirst({ where: { companyId, kind: due.kind, period: due.period, challan: dto.challan, takenBackAt: null }, select: { id: true } })) throw challanTwice(due.kind);
      if (isAsked && dto.holdsHidden === undefined) throw sayWhose();
      const ownerOnly = holdsOwnersPay(facts) || (isAsked && dto.holdsHidden === true);
      const payment = await tx.hrDuePayment.create({ data: { ...sent, companyId, key: dto.key, ownerOnly, enteredById: user.id, enteredAt: new Date() } });
      const account = await this.books.paid(tx, user, { loaded, facts }, payment, { booksAccountId: dto.booksAccountId ?? null, unpaidInBooks: dto.unpaidInBooks ?? false, knowsBooks: dto.knowsBooks ?? false });
      await this.books.settle(tx, user, loaded, due, today);
      await recordAboutDue(tx, user, 'PAY_DUE_PAID', due, ownerOnly, [...amountsOf(sent), { field: 'paymentDate', to: dto.paidOn }, { field: 'challan', to: dto.challan }, ...(account ? [{ field: 'account', to: account }] : [])]);
    });
    // Somebody sent the same in the same moment: the second time it is found.
    await write().catch((error: unknown) => {
      if (isUniqueViolation(error)) return write();
      throw error;
    });
    return this.one(user, companyId, due, today);
  }

  /** A payment that was entered by mistake. It stays in the list with the reason. */
  async takeBack(user: RequestUser, id: string, paymentId: string, reason: string): Promise<DueDto> {
    const { companyId, due, today } = await this.open(user, id);
    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const { loaded, facts } = await this.ownersNow(tx, user, companyId, due, today);
      const payment = await tx.hrDuePayment.findFirst({ where: { id: paymentId, companyId, kind: due.kind, period: due.period } });
      const ownerOnly = !!payment && isOwnersPayment(payment, facts, loaded);
      if (!payment || (ownerOnly && !isOwner(user)) || !(await this.knowsPayments(tx, user, companyId, loaded, facts))) throw noPayment();
      // Pressed twice, or by two people: it is done, as asked.
      if (payment.takenBackAt) return;
      await this.books.takenBack(tx, user, payment);
      await tx.hrDuePayment.update({ where: { id: paymentId }, data: { takenBackById: user.id, takenBackAt: new Date(), takeBackReason: reason } });
      await this.books.settle(tx, user, loaded, due, today);
      await recordAboutDue(tx, user, 'PAY_DUE_PAYMENT_TAKEN_BACK', due, ownerOnly, [...amountsOf(payment), { field: 'challan', to: payment.challan }], reason);
    });
    return this.one(user, companyId, due, today);
  }

  /** The due behind an address, for somebody who may hear of it. */
  async open(user: RequestUser, id: string): Promise<{ companyId: string; due: Due; loaded: LoadedDues; today: Date; facts: DueFacts }> {
    const companyId = requireCompanyId(user);
    const today = await companyToday(this.prisma, companyId);
    const due = dueOfId(id);
    const loaded = due && (await loadDues(this.prisma, companyId, today));
    const facts = loaded && factsFor(isOwner(user), loaded, id);
    if (!due || !loaded || !facts) throw noDue();
    return { companyId, due, loaded, today, facts };
  }

  async one(user: RequestUser, companyId: string, due: Due, today: Date): Promise<DueDto> {
    return (await this.shown(user, companyId, await loadDues(this.prisma, companyId, today), [due], today))[0];
  }

  /**
   * Whose pay of the due only the Owner sees, before a payment is written. With these people locked nobody is hidden in the same
   * moment: the line in the history would keep an amount that holds their pay.
   */
  private async ownersNow(tx: Tx, user: RequestUser, companyId: string, due: Due, today: Date): Promise<{ loaded: LoadedDues; facts: DueFacts }> {
    const { period } = due;
    const ofMonths = { companyId, run: APPROVED, OR: salaryMonthsOf(due).map((month) => ({ forYear: month.getUTCFullYear(), forMonth: month.getUTCMonth() + 1 })) };
    const others = { companyId, run: APPROVED, OR: [{ statutory: { some: { month: period } } }, { lines: { some: { kind: { in: ['PF_MISSED' as const, 'PROFESSIONAL_TAX' as const] } } } }] };
    // Income tax goes by the month of the payment, whichever months it pays.
    const { start, end } = due.month;
    const paid = due.kind === 'INCOME_TAX' ? await tx.hrPayment.findMany({ where: { companyId, state: 'PAID', paidOn: { gte: start, lte: end } }, select: { employeeId: true } }) : [];
    const runs = { companyId, run: { ...APPROVED, OR: salaryMonthsOf(due).map((month) => ({ periodYear: month.getUTCFullYear(), periodMonth: month.getUTCMonth() + 1 })) } };
    const people = [...paid, ...(await tx.payslip.findMany({ where: { OR: [ofMonths, others, ...(due.kind === 'INCOME_TAX' ? [runs] : [])] }, select: { employeeId: true }, distinct: ['employeeId'] }))];
    await lockPeople(tx, companyId, [...new Set(people.map(({ employeeId }) => employeeId))]);
    // As an approval does it: what the runs and the payments have of the charge is worked out by one after the other.
    await lockCharge(tx, companyId);
    const loaded = await loadDues(tx, companyId, today);
    const facts = factsFor(isOwner(user), loaded, dueId(due));
    if (!facts) throw noDue();
    if (holdsOwnersPay(facts) && !isOwner(user)) throw ownersDue();
    return { loaded, facts };
  }

  /**
   * With books in use the entry of a payment goes by those before it, and so does every refusal. Whoever may not know one of these waits for
   * the Owner, as the page says it.
   */
  private async knowsPayments(tx: Tx, user: RequestUser, companyId: string, loaded: LoadedDues, facts: DueFacts): Promise<boolean> {
    if (isOwner(user) || !(await this.books.isInUse(tx, companyId))) return true;
    const { kind, period } = facts.due;
    return paymentsFor(false, await tx.hrDuePayment.findMany({ where: { companyId, kind, period } }), facts, loaded).shown !== null;
  }

  /** Leaves out what this person may not hear of. */
  private async shown(user: RequestUser, companyId: string, loaded: LoadedDues, asked: Due[], today: Date): Promise<DueDto[]> {
    const dues = asked.flatMap((due) => factsFor(isOwner(user), loaded, dueId(due)) ?? []);
    if (!dues.length) return [];
    const of = { companyId, period: { in: [...new Set(dues.map(({ due }) => due.period.getTime()))].map((time) => new Date(time)) } };
    const [moved, payments, files, hasBooks] = await Promise.all([
      this.prisma.hrDue.findMany({ where: of }),
      this.prisma.hrDuePayment.findMany({ where: of, include: { booksAccount: { select: { code: true, name: true } } }, orderBy: [{ paidOn: 'asc' }, { enteredAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.hrDueFile.findMany({ where: of, orderBy: [{ madeAt: 'desc' }, { id: 'desc' }] }),
      this.books.isInUse(this.prisma, companyId),
    ]);
    const ids = new Set([...payments.flatMap(({ enteredById, takenBackById }) => [enteredById, takenBackById]), ...files.map(({ madeById }) => madeById)].filter((id) => id !== null));
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]));
    const nameOf = (id: string | null) => (id && names.get(id)) || 'A former user';
    const keyOf = ({ kind, period }: { kind: HrDueKind; period: Date }) => dueId({ kind, period });
    const [movedOf, paymentsOf, filesOf] = [new Map(moved.map((row) => [keyOf(row), row])), groupBy<ReadPayment>(payments, keyOf), groupBy<HrDueFile>(files, keyOf)];

    const alone = hasBooks && isOwner(user) ? await this.books.standAlone(this.prisma, companyId, dues.filter(holdsOwnersPay)) : new Map<string, string>();
    return dues.map((facts) => {
      const { due, waits, owners, hasOwnersRun, parts } = facts;
      const [key, own] = [keyOf(due), movedOf.get(keyOf(due))];
      const lines = linesOf(facts, loaded);
      const amount = totalOf(lines);
      const before = takenBefore(due, loaded);
      const { shown: ofDue, paid } = paymentsFor(isOwner(user), paymentsOf.get(key) ?? [], facts, loaded);
      const { byDay, byLaw: law, dueOn } = lastDaysOf(facts, loaded, paid, own?.dueOn);
      const live = (paymentsOf.get(key) ?? []).filter(({ takenBackAt }) => !takenBackAt).sort((a, b) => a.enteredAt.getTime() - b.enteredAt.getTime() || (a.id < b.id ? -1 : 1));
      const inBooks = ofDue && hasBooks ? this.books.about(isOwner(user), facts, loaded, live, alone.get(key) ?? null) : null;
      const itsFiles = (filesOf.get(key) ?? []).filter(({ ownerOnly }) => !ownerOnly || isOwner(user));
      return {
        id: key, kind: due.kind, month: monthText(due.period), dueOn: dueOn && formatDay(dueOn), dueByLaw: law && formatDay(law), movedReason: own?.dueOn ? own.reason : null, version: own?.version ?? 0,
        waits, inOwnersRun: owners.size, amount: money(amount), lines: lines.map(({ name, amount: own, place, dueOn: day }) => ({ name, amount: money(own), placeId: place?.id ?? null, place: place?.name ?? null, dueOn: day ? formatDay(day) : null })),
        paid: ofDue && money(paid), state: ofDue && !waits ? stateOf(byDay, paid, today) : null, payments: ofDue && ofDue.map((payment) => shownPayment(payment, nameOf, { live, stays: inBooks?.stays[live.indexOf(payment)] })), asksWhose: asksWhose(isOwner(user), facts, loaded), books: inBooks?.books ?? null, takenBefore: before && monthText(before),
        openFiles: due.kind === 'PF' ? openFiles(parts.pf, filesOf.get(key) ?? []) : [], files: itsFiles.map((file) => shownFile(file, nameOf, isOwner(user) || !(hasOwnersRun || isFromBefore(file.madeAt, loaded.hiddenSince)))),
      };
    });
  }
}

/** The files that somebody still has to make, in the two groups that never share one. */
function openFiles(parts: PfPart[], files: HrDueFile[]): OpenFileDto[] {
  const filed = files.filter(({ approvedOn }) => approvedOn).flatMap(filedIn);
  const people = [...pfByPerson(parts).values()];
  return [false, true].flatMap((ownerOnly) => {
    const open = openForFile(people.filter(({ isOwners }) => isOwners === ownerOnly), filed);
    return ([['MONTH', open.month.length], ['ARREARS', open.arrears.length]] as const).flatMap(([what, count]) => (count ? [{ what, ownerOnly, people: count }] : []));
  });
}

type ReadPayment = HrDuePayment & { booksAccount: { code: string; name: string } | null };
const shownPayment = ({ id, paidOn, amount, interest, fee, challan, enteredById, enteredAt, takenBackById, takenBackAt, takeBackReason, booksAccount }: ReadPayment, nameOf: (id: string | null) => string, { live, stays }: { live: ReadPayment[]; stays?: Prisma.Decimal }): DuePaymentDto => ({
  newerFirst: !takenBackAt && live.some((one) => isNewerInBooks(one, { id, enteredAt })), staysOpen: stays?.gt(0) ? money(stays) : null, id, paidOn: formatDay(paidOn), amount: money(amount), interest: money(interest), fee: money(fee), challan, by: nameOf(enteredById), at: enteredAt.toISOString(),
  takenBack: takenBackAt && { by: nameOf(takenBackById), at: takenBackAt.toISOString(), reason: takeBackReason ?? '' }, account: accountName(booksAccount),
});
/** `seesCount`: somebody who is the Owner's now could be in it, and then how many were is for the Owner. */
const shownFile = ({ id, what, ownerOnly, people, madeById, madeAt, approvedOn }: HrDueFile, nameOf: (id: string | null) => string, seesCount: boolean): DueFileDto => ({
  id, what, ownerOnly, people: seesCount ? filedIn({ people }).length : null, by: nameOf(madeById), at: madeAt.toISOString(), approvedOn: approvedOn && formatDay(approvedOn),
});

type Sent = Pick<HrDuePayment, 'kind' | 'period' | 'paidOn' | 'amount' | 'interest' | 'fee' | 'challan'>;
const contentOf = ({ kind, period, paidOn, amount, interest, fee, challan }: Sent) => JSON.stringify([kind, formatDay(period), formatDay(paidOn), money(amount), money(interest), money(fee), challan]);
const amountsOf = ({ amount, interest, fee }: Pick<Sent, 'amount' | 'interest' | 'fee'>): HrChange[] =>
  Object.entries({ amount, interest, fee }).flatMap(([field, value]) => (value.isZero() ? [] : [{ field, to: money(value) }]));

/**
 * The line in the history. `ownerOnly`: the amount can hold pay that only the Owner knows, so nobody else ever reads the line, also
 * once the person is shown again.
 */
async function recordAboutDue(tx: Tx, user: RequestUser, action: PayDueAction, due: Due, ownerOnly: boolean, changes: HrChange[], reason?: string): Promise<void> {
  await recordHrChange(tx, user, { action, reason, ownerOnly, changes: [...named(due), ...changes] });
}
