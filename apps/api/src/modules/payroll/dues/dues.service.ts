import { Injectable } from '@nestjs/common';
import { type HrDueFile, type HrDuePayment, Prisma, RoleName } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { type HrChange, type PayDueAction, recordHrChange, recordHrChanges } from '../../employees/hr-history';
import { assertUnchanged } from '../../hr-setup/changed-meanwhile';
import { refused } from '../../hr-setup/refusals';
import { employedDays } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { monthText } from '../pay-months';
import { groupBy } from '../run-staff';
import { money } from '../statutory/pay-view';
import { dueByLaw, dueId, dueOfId, esiDue, type FiledPerson, openForFile, pfByPerson, pfDue, stateOf, totalOf } from './due-amounts';
import { challanTwice, keyUsed, noDue, noPayment, ownersDue, runSentBack, sayWhose } from './due-refusals';
import { APPROVED, loadDues, type LoadedDues, type MonthOfDues } from './dues.loader';
import type { DueDto, DueFileDto, DuePaymentDto, MoveDueDto, OpenFileDto, PayDueDto } from './dues.dto';

type Tx = Prisma.TransactionClient;
export type Due = NonNullable<ReturnType<typeof dueOfId>>;
const isOwner = ({ role }: RequestUser) => role === RoleName.OWNER;
/** Entered when the pay of somebody who is hidden now was still in the sum. It stays so when their payslip leaves the run. */
const isFromBefore = ({ enteredAt }: Pick<HrDuePayment, 'enteredAt'>, hiddenSince: Date | null) => hiddenSince !== null && enteredAt < hiddenSince;
/** Somebody hidden can be paid for in this month although no approved run has them. Whether a payment is also for them only the Owner knows. */
const asksWhose = (user: RequestUser, { hidden }: LoadedDues, { owners }: Pick<MonthOfDues, 'owners'>, { month }: Pick<Due, 'month'>) => isOwner(user) && !owners.size && hidden.some((person) => employedDays(person, month));
const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
export const filedIn = ({ people }: Pick<HrDueFile, 'people'>) => people as unknown as FiledPerson[];

/** What a person may hear of a month: nothing while only the Owner has it. */
export function monthFor(user: RequestUser, loaded: LoadedDues, { kind, month }: Pick<Due, 'kind' | 'month'>): MonthOfDues | null {
  const found = loaded.months.get(monthText(month.start));
  const since = kind === 'PF' ? loaded.pfSince : loaded.esiSince;
  if (!found || !since || since > month.end || !(found.isShown || isOwner(user))) return null;
  return isOwner(user) ? found : forOthers(found);
}
/** Without the people whom only the Owner sees. */
const forOthers = (month: MonthOfDues): MonthOfDues => ({ ...month, pf: month.pf.filter(({ isOwners }) => !isOwners), esi: month.esi.filter(({ isOwners }) => !isOwners) });
const linesOf = ({ kind, month: ofDue }: Due, month: MonthOfDues, { law }: LoadedDues) => (month.waits ? [] : kind === 'PF' ? pfDue(month.pf, law, ofDue) : esiDue(month.esi));

/**
 * What the company owes for PF and ESI of each salary month, and what was paid. The amounts come from the payslips each time.
 * While somebody of a month is in the Owner's run, only the Owner sees and enters payments: they tell what the whole amount is. A
 * payment that was entered before somebody was hidden stays with the Owner too, whoever is in the run by now, and so does one of
 * which the Owner says that it holds hidden pay.
 * A run can be sent back after its due was paid or filed. The month stays in the list then, so that no challan is lost.
 */
@Injectable()
export class DuesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: RequestUser): Promise<DueDto[]> {
    const companyId = requireCompanyId(user);
    const today = await companyToday(this.prisma, companyId);
    const loaded = await loadDues(this.prisma, companyId, today);
    const dues = [...loaded.months.keys()].sort().reverse().flatMap((month) => (['PF', 'ESI'] as const).map((kind) => dueOfId(dueId(kind, month))!)).filter((due) => monthFor(user, loaded, due));
    return this.shown(user, companyId, loaded, dues, today);
  }

  /** The last day, which an authority sometimes moves. */
  async move(user: RequestUser, id: string, { dueOn, reason, version }: MoveDueDto): Promise<DueDto> {
    const { companyId, due, loaded, today } = await this.open(user, id);
    const law = dueByLaw(due.kind, due.month, loaded.law);
    if (dueOn && dueOn <= formatDay(due.month.end)) throw refused('dueOn', 'Choose a day after the salary month.');
    const place = { companyId, kind: due.kind, period: due.period };
    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const before = await tx.hrDue.findUnique({ where: { companyId_kind_period: place } });
      await assertUnchanged(tx, version, before);
      const next = { dueOn: dueOn ? parseDay(dueOn) : null, reason, version: (before?.version ?? 0) + 1, changedById: user.id, changedAt: new Date() };
      await tx.hrDue.upsert({ where: { companyId_kind_period: place }, create: { ...place, ...next }, update: next });
      const day = (moved: Date | null | undefined) => (moved ?? law ? formatDay((moved ?? law)!) : null);
      await recordHrChange(tx, user, { action: 'PAY_DUE_MOVED', reason, changes: [...named(due), { field: 'dueOn', from: day(before?.dueOn), to: day(next.dueOn) }] });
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
    if (paidOn <= due.month.start) throw refused('paidOn', 'Choose a day after the beginning of the salary month.');
    const sent = { kind: due.kind, period: due.period, paidOn, amount, interest, fee, challan: dto.challan };
    const write = () => runSerializableTxWithRetry(this.prisma, async (tx) => {
      const { loaded, month } = await this.ownersNow(tx, user, companyId, due, today);
      const { owners, waits } = month;
      const isAsked = asksWhose(user, loaded, month, due);
      const before = await tx.hrDuePayment.findUnique({ where: { companyId_key: { companyId, key: dto.key } } });
      if (before) {
        if (contentOf(before) !== contentOf(sent) || (isAsked && before.ownerOnly !== dto.holdsHidden)) throw keyUsed();
        return;
      }
      if (waits) throw runSentBack();
      if (await tx.hrDuePayment.findFirst({ where: { companyId, kind: due.kind, period: due.period, challan: dto.challan, takenBackAt: null }, select: { id: true } })) throw challanTwice();
      if (isAsked && dto.holdsHidden === undefined) throw sayWhose();
      const ownerOnly = owners.size > 0 || (isAsked && dto.holdsHidden === true);
      await tx.hrDuePayment.create({ data: { ...sent, companyId, key: dto.key, ownerOnly, enteredById: user.id, enteredAt: new Date() } });
      await recordAboutDue(tx, user, 'PAY_DUE_PAID', due, owners, [...(ownerOnly ? [] : amountsOf(sent)), { field: 'paymentDate', to: dto.paidOn }, { field: 'challan', to: dto.challan }]);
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
      const { loaded: { hiddenSince }, month: { owners } } = await this.ownersNow(tx, user, companyId, due, today);
      const payment = await tx.hrDuePayment.findFirst({ where: { id: paymentId, companyId, kind: due.kind, period: due.period } });
      const isOwners = payment && (payment.ownerOnly || isFromBefore(payment, hiddenSince));
      if (!payment || (isOwners && !isOwner(user))) throw noPayment();
      // Pressed twice, or by two people: it is done, as asked.
      if (payment.takenBackAt) return;
      await tx.hrDuePayment.update({ where: { id: paymentId }, data: { takenBackById: user.id, takenBackAt: new Date(), takeBackReason: reason } });
      await recordAboutDue(tx, user, 'PAY_DUE_PAYMENT_TAKEN_BACK', due, owners, [...(isOwners ? [] : amountsOf(payment)), { field: 'challan', to: payment.challan }], reason);
    });
    return this.one(user, companyId, due, today);
  }

  /** The due behind an address, for somebody who may hear of it. */
  async open(user: RequestUser, id: string): Promise<{ companyId: string; due: Due; loaded: LoadedDues; today: Date; month: MonthOfDues; owners: ReadonlySet<string> }> {
    const companyId = requireCompanyId(user);
    const today = await companyToday(this.prisma, companyId);
    const due = dueOfId(id);
    const loaded = due && (await loadDues(this.prisma, companyId, today));
    const month = loaded && monthFor(user, loaded, due);
    if (!due || !loaded || !month) throw noDue();
    return { companyId, due, loaded, today, month, owners: month.owners };
  }

  async one(user: RequestUser, companyId: string, due: Due, today: Date): Promise<DueDto> {
    return (await this.shown(user, companyId, await loadDues(this.prisma, companyId, today), [due], today))[0];
  }

  /**
   * Whose pay of the month only the Owner sees, before a payment is written. With these people locked nobody is hidden in the same
   * moment: the line in the history would keep an amount that holds their pay.
   */
  private async ownersNow(tx: Tx, user: RequestUser, companyId: string, { period }: Due, today: Date): Promise<{ loaded: LoadedDues; month: MonthOfDues }> {
    const ofMonth = { companyId, run: APPROVED, forYear: period.getUTCFullYear(), forMonth: period.getUTCMonth() + 1 };
    const others = { companyId, run: APPROVED, OR: [{ statutory: { some: { month: period } } }, { lines: { some: { kind: 'PF_MISSED' as const } } }] };
    const people = await tx.payslip.findMany({ where: { OR: [ofMonth, others] }, select: { employeeId: true }, distinct: ['employeeId'] });
    await lockPeople(tx, companyId, people.map(({ employeeId }) => employeeId));
    const loaded = await loadDues(tx, companyId, today);
    const month = loaded.months.get(monthText(period));
    if (!month) throw noDue();
    if (month.owners.size && !isOwner(user)) throw ownersDue();
    return { loaded, month };
  }

  private async shown(user: RequestUser, companyId: string, loaded: LoadedDues, dues: Due[], today: Date): Promise<DueDto[]> {
    if (!dues.length) return [];
    const of = { companyId, period: { in: [...new Set(dues.map(({ period }) => period.getTime()))].map((time) => new Date(time)) } };
    const [moved, payments, files] = await Promise.all([
      this.prisma.hrDue.findMany({ where: of }),
      this.prisma.hrDuePayment.findMany({ where: of, orderBy: [{ paidOn: 'asc' }, { enteredAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.hrDueFile.findMany({ where: of, orderBy: [{ madeAt: 'desc' }, { id: 'desc' }] }),
    ]);
    const ids = new Set([...payments.flatMap(({ enteredById, takenBackById }) => [enteredById, takenBackById]), ...files.map(({ madeById }) => madeById)].filter((id) => id !== null));
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]));
    const nameOf = (id: string | null) => (id && names.get(id)) || 'A former user';
    const keyOf = ({ kind, period }: { kind: string; period: Date }) => dueId(kind, monthText(period));
    const [movedOf, paymentsOf, filesOf] = [new Map(moved.map((row) => [keyOf(row), row])), groupBy<HrDuePayment>(payments, keyOf), groupBy<HrDueFile>(files, keyOf)];

    return dues.map((due) => {
      const month = monthFor(user, loaded, due)!;
      const [key, own] = [keyOf(due), movedOf.get(keyOf(due))];
      const lines = linesOf(due, month, loaded);
      const [amount, law] = [totalOf(lines), dueByLaw(due.kind, due.month, loaded.law)];
      const dueOn = own?.dueOn ?? law;
      const isOwners = (payment: HrDuePayment) => payment.ownerOnly || isFromBefore(payment, loaded.hiddenSince);
      // What the Owner has taken back counts for nobody, and others hear nothing of it.
      const ofDue = (paymentsOf.get(key) ?? []).filter((payment) => isOwner(user) || !payment.takenBackAt || !isOwners(payment));
      // From a payment of the whole amount anybody could work out what is hidden.
      const seesPayments = isOwner(user) || (!month.owners.size && !ofDue.some(isOwners));
      const paid = ofDue.filter(({ takenBackAt }) => !takenBackAt).reduce((sum, payment) => sum.plus(payment.amount), new Prisma.Decimal(0));
      const itsFiles = (filesOf.get(key) ?? []).filter(({ ownerOnly }) => !ownerOnly || isOwner(user));
      return {
        id: key, kind: due.kind, month: monthText(due.period), dueOn: dueOn && formatDay(dueOn), dueByLaw: law && formatDay(law), movedReason: own?.dueOn ? own.reason : null, version: own?.version ?? 0,
        waits: month.waits, inOwnersRun: month.owners.size, amount: money(amount), lines: lines.map(({ name, amount }) => ({ name, amount: money(amount) })),
        paid: seesPayments ? money(paid) : null, state: seesPayments && !month.waits ? stateOf(amount, paid, dueOn, today) : null, payments: seesPayments ? ofDue.map((payment) => shownPayment(payment, nameOf)) : null, asksWhose: asksWhose(user, loaded, month, due),
        openFiles: due.kind === 'PF' ? openFiles(month, filesOf.get(key) ?? []) : [], files: itsFiles.map((file) => shownFile(file, nameOf, isOwner(user) || !isOlder(file, loaded.hiddenSince))),
      };
    });
  }
}

/** The files that somebody still has to make, in the two groups that never share one. */
function openFiles(month: MonthOfDues, files: HrDueFile[]): OpenFileDto[] {
  const filed = files.filter(({ approvedOn }) => approvedOn).flatMap(filedIn);
  const people = [...pfByPerson(month.pf).values()];
  return [false, true].flatMap((ownerOnly) => {
    const open = openForFile(people.filter(({ isOwners }) => isOwners === ownerOnly), filed);
    return ([['MONTH', open.month.length], ['ARREARS', open.arrears.length]] as const).flatMap(([what, count]) => (count ? [{ what, ownerOnly, people: count }] : []));
  });
}

const shownPayment = ({ id, paidOn, amount, interest, fee, challan, enteredById, enteredAt, takenBackById, takenBackAt, takeBackReason }: HrDuePayment, nameOf: (id: string | null) => string): DuePaymentDto => ({
  id, paidOn: formatDay(paidOn), amount: money(amount), interest: money(interest), fee: money(fee), challan, by: nameOf(enteredById), at: enteredAt.toISOString(),
  takenBack: takenBackAt && { by: nameOf(takenBackById), at: takenBackAt.toISOString(), reason: takeBackReason ?? '' },
});
/** Made when somebody who is hidden now could be in it: how many were is for the Owner. */
export const isOlder = ({ madeAt }: Pick<HrDueFile, 'madeAt'>, hiddenSince: Date | null) => hiddenSince !== null && madeAt < hiddenSince;
const shownFile = ({ id, what, ownerOnly, people, madeById, madeAt, approvedOn }: HrDueFile, nameOf: (id: string | null) => string, seesCount: boolean): DueFileDto => ({
  id, what, ownerOnly, people: seesCount ? filedIn({ people }).length : null, by: nameOf(madeById), at: madeAt.toISOString(), approvedOn: approvedOn && formatDay(approvedOn),
});

type Sent = Pick<HrDuePayment, 'kind' | 'period' | 'paidOn' | 'amount' | 'interest' | 'fee' | 'challan'>;
const contentOf = ({ kind, period, paidOn, amount, interest, fee, challan }: Sent) => JSON.stringify([kind, formatDay(period), formatDay(paidOn), money(amount), money(interest), money(fee), challan]);
const amountsOf = ({ amount, interest, fee }: Pick<Sent, 'amount' | 'interest' | 'fee'>): HrChange[] =>
  Object.entries({ amount, interest, fee }).flatMap(([field, value]) => (value.isZero() ? [] : [{ field, to: money(value) }]));

const named = ({ kind, period }: Due): HrChange[] => [{ field: 'due', to: kind }, { field: 'dueMonth', to: monthText(period) }];
/**
 * The line in the history. While somebody of the month is in the Owner's run it is about these people and has no amount: then
 * only the Owner reads it for as long as their pay is hidden, and nobody works something out later.
 */
async function recordAboutDue(tx: Tx, user: RequestUser, action: PayDueAction, due: Due, owners: ReadonlySet<string>, changes: HrChange[], reason?: string): Promise<void> {
  if (!owners.size) await recordHrChange(tx, user, { action, reason, changes: [...named(due), ...changes] });
  else await recordHrChanges(tx, user, { action, reason, people: [...owners].map((employeeId) => ({ employeeId, changes: named(due) })) });
}
