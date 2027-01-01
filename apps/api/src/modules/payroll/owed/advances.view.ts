import { type HrPaidBackHow, Prisma } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import type { HrRules } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { lawOn, loadLawValues, TAMIL_NADU } from '../../hr-settings/law-values';
import { addUp, FINISHED, openOf } from '../month/finished';
import { isOwedIn } from '../month/whose-months';
import { payMonth } from '../month-pay';
import { formatDay } from '../pay-lines';
import { monthInWords, monthsLater, monthText } from '../pay-months';
import { heldMonths } from '../run/held';
import { loadLastPays } from '../run/last-pays.loader';
import { loadLeavers } from '../run/leavers.loader';
import { seesOwnersRuns } from '../run/whose-month';
import { firstPayMonth } from '../setup/setup.loader';
import { later, rupees } from '../statutory/covers';
import { money } from '../statutory/pay-view';
import { type Limits, planMonths } from './advance-plan';
import type { OwedDto, OwedMoveDto } from './advances.dto';

/** What people owe, as a reader may know it. */

type Db = Prisma.TransactionClient;

/** With what finished runs have taken of it. A draft has taken nothing yet, and what one in review has taken comes back when that run does. */
export const OWED_ROW = {
  employee: { select: { id: true, name: true, employeeCode: true, userId: true, payHiddenAt: true, joiningDate: true, exitDate: true, status: true, isActive: true, createdAt: true } },
  component: { select: { name: true } },
  run: { select: { status: true, ownerOnly: true, periodYear: true, periodMonth: true } },
  payments: { orderBy: [{ enteredAt: 'asc' }, { id: 'asc' }] },
  payslipLines: {
    where: { payslip: { run: FINISHED } },
    select: { amount: true, owedId: true, detail: true, payslip: { select: { forYear: true, forMonth: true, run: { select: { id: true, status: true, periodYear: true, periodMonth: true, ownerOnly: true, reviewedAt: true } } } } },
  },
} satisfies Prisma.HrOwedInclude;
export type OwedRow = Prisma.HrOwedGetPayload<{ include: typeof OWED_ROW }>;

/** What nobody but the Owner hears of: everything about somebody whose pay is hidden, and what a run of the Owner's has booked. */
export const isOwedToldTo = (user: RequestUser, { employee, run }: Pick<OwedRow, 'employee' | 'run'>): boolean => !isPayHiddenFrom(user, employee) && (!run?.ownerOnly || seesOwnersRuns(user));

const isLive = ({ takenBackAt }: { takenBackAt: Date | null }) => takenBackAt === null;
export const leftOf = ({ id, amount, payments, payslipLines }: Pick<OwedRow, 'id' | 'amount' | 'payments' | 'payslipLines'>): Prisma.Decimal => openOf({ id, amount, payments: payments.filter(isLive) }, [{ lines: payslipLines }]);
export const isClosing = (how: HrPaidBackHow): how is 'GIVEN_UP' | 'MISTAKE' => how === 'GIVEN_UP' || how === 'MISTAKE';

/** Why an advance cannot be closed as a mistake yet, where only runs in review have taken something of it: it is whole again once they are sent back. Null: something else is gone too, or it is a run that this reader is not told of. */
export function takenInReview(user: RequestUser, { payments, payslipLines }: Pick<OwedRow, 'payments' | 'payslipLines'>): string | null {
  const taken = payslipLines.filter(({ amount }) => amount.gt(0));
  if (!taken.length || payments.some(isLive) || taken.some(({ payslip: { run } }) => run.status !== 'REVIEW' || (run.ownerOnly && !seesOwnersRuns(user)))) return null;
  const names = [...new Set(taken.map(({ payslip: { run } }) => `${run.ownerOnly ? 'your own run' : 'the run'} for ${monthInWords(payMonth(run.periodYear, run.periodMonth).start)}`))];
  const isOne = names.length === 1;
  return `${rupees(addUp(taken.map(({ amount }) => amount)))} of this advance is cut by ${names.join(' and ')}, which ${isOne ? 'is' : 'are'} not approved yet. Send ${isOne ? 'that run' : 'those runs'} back to draft first. Then the advance can be closed as entered by mistake.`;
}

/** `isHeld`: a finished run holds the month of a person. `isOpen`: it is still to be paid, so none does, and they work here in it and are paid through payroll. */
export type IsOpenMonth = (employeeId: string, month: Date) => boolean;
type Person = OwedRow['employee'];
export async function loadOpenMonths(db: Db, companyId: string, people: readonly Person[], firstMonth: Date): Promise<{ isOpen: IsOpenMonth; isHeld: IsOpenMonth }> {
  const employeeId = { in: people.map(({ id }) => id) };
  const [held, marks, timeZone] = await Promise.all([
    heldMonths(db, companyId, { employeeId, holdsMonth: { not: null } }),
    db.hrPersonStatutory.findMany({ where: { companyId, employeeId, notPaidFrom: { not: null } }, select: { employeeId: true, notPaidFrom: true } }),
    companyTimeZone(db, companyId),
  ]);
  const factsOf = new Map(people.map((person) => [person.id, {
    ...person, notPaidFrom: marks.find((mark) => mark.employeeId === person.id)?.notPaidFrom ?? null, addedIn: person.joiningDate ? null : monthsLater(businessDate(person.createdAt, timeZone), 0),
  }]));
  const isHeld: IsOpenMonth = (id, month) => !!held.get(id)?.some((one) => one.month.getTime() === month.getTime());
  return { isHeld, isOpen: (id, month) => month >= firstMonth && isOwedIn(factsOf.get(id)!, month) && !isHeld(id, month) };
}

/** The first months from one on that are still to be paid. Beyond a year after today nobody plans. */
export function openMonthsFrom(isOpen: IsOpenMonth, employeeId: string, from: Date, today: Date, count: number): Date[] {
  const months: Date[] = [];
  const last = later(monthsLater(today, 12), monthsLater(from, 12));
  for (let month = monthsLater(from, 0); month <= last && months.length < count; month = monthsLater(month, 1)) if (isOpen(employeeId, month)) months.push(month);
  return months;
}

/** Rows as this reader may know them, in the order in which they come. */
export async function shownOwed(db: Db, user: RequestUser, rules: HrRules, companyId: string, rows: readonly OwedRow[], today: Date): Promise<OwedDto[]> {
  if (!rows.length) return [];
  const people = [...new Map(rows.map(({ employee }) => [employee.id, employee])).values()];
  const firstMonth = (await firstPayMonth(db, companyId)) ?? monthsLater(today, 0);
  const timeZone = await companyTimeZone(db, companyId);
  const [{ isOpen }, leaverOf, law, withLeaverRun, users] = await Promise.all([
    loadOpenMonths(db, companyId, people, firstMonth), loadLeavers(db, companyId, people, today), loadLawValues(db), leaverRunsToCome(db, companyId, people, today, timeZone),
    db.user.findMany({ where: { id: { in: rows.flatMap(({ payments }) => payments.flatMap(({ enteredById, takenBackById }) => [enteredById, ...(takenBackById ? [takenBackById] : [])])) } }, select: { id: true, name: true } }),
  ]);
  const limits = lawOn(law, 'ADVANCE_LIMITS', TAMIL_NADU, today)!;
  const names = new Map(users.map(({ id, name }) => [id, name]));
  const nameOf = (id: string) => names.get(id) ?? 'A former user';
  const maySend = holdsPermission(user.permissions ?? [], 'payroll:manage') && !user.apiKeyId && !user.supportSessionId;
  return rows.map((row): OwedDto => {
    const { id, employee, kind, month, component, givenOn, amount, monthlyCut, firstCut, skipped, payments, payslipLines, reason, version } = row;
    const live = payments.filter(isLive);
    const sumOf = (some: readonly { amount: Prisma.Decimal }[]) => money(addUp(some.map((one) => one.amount)));
    const left = leftOf(row);
    const [plan, leaver] = [planOf(row, left, limits, (one) => isOpen(employee.id, one), today), leaverOf(employee.id)];
    // Whoever has left has a last run of their own. Of whoever works here an advance waits for its next cut, and anything else for any pay.
    const canTake = leaver.lastDay ? leaver.inMonthlyRun || withLeaverRun.has(employee.id) : kind === 'ADVANCE' ? plan.nextCut !== null : openMonthsFrom(isOpen, employee.id, firstMonth, today, 1).length > 0;
    return {
      id, employee: { id: employee.id, name: employee.name, employeeCode: employee.employeeCode }, kind, month: month && monthText(month), part: component?.name ?? null,
      givenOn: givenOn && formatDay(givenOn), fromBefore: !!givenOn && givenOn < firstMonth,
      amount: money(amount), taken: sumOf(payslipLines), paidBack: sumOf(live.filter(({ how }) => !isClosing(how))), givenUp: sumOf(live.filter(({ how }) => isClosing(how))), left: money(left),
      monthlyCut: monthlyCut && money(monthlyCut), firstCut: firstCut && monthText(firstCut), ...plan,
      skipped: inOrder(skipped).map(monthText), reason, version, mayChange: maySend && !rules.isOwn(employee), ...leaver, noRun: left.gt(0) && !canTake, moves: movesOf(user, payments, payslipLines, nameOf, (at) => formatDay(businessDate(at, timeZone))),
    };
  });
}

/** Whose leaver run is still open or to come: a draft or one in review, or somebody who stands under the last pays of Home. */
async function leaverRunsToCome(db: Db, companyId: string, people: readonly Person[], today: Date, timeZone: string): Promise<ReadonlySet<string>> {
  const left = people.filter(({ exitDate }) => exitDate && exitDate < today);
  if (!left.length) return new Set();
  const [toCome, open] = await Promise.all([
    loadLastPays(db, companyId, left, today, timeZone),
    db.hrRunPerson.findMany({ where: { companyId, employeeId: { in: left.map(({ id }) => id) }, run: { type: 'LEAVER', status: { in: ['DRAFT', 'REVIEW'] } } }, select: { employeeId: true } }),
  ]);
  return new Set([...(toCome ?? []).map(({ id }) => id), ...open.map(({ employeeId }) => employeeId)]);
}

const inOrder = (days: readonly Date[]) => [...days].sort((a, b) => a.getTime() - b.getTime());

/** Only an advance has a plan. `isOpen`: as in loadOpenMonths, for the person. */
function planOf({ firstCut, skipped }: OwedRow, left: Prisma.Decimal, limits: Limits, isOpen: (month: Date) => boolean, today: Date): Pick<OwedDto, 'nextCut' | 'canSkip'> {
  if (!firstCut || left.lte(0)) return { nextCut: null, canSkip: [] };
  const isSkipped = (month: Date) => skipped.some((one) => one.getTime() === month.getTime());
  // Small cuts can go on after the plan.
  let next: Date | null = null;
  for (let month = firstCut; !next && month <= later(monthsLater(today, 12), monthsLater(firstCut, limits.cuts)); month = monthsLater(month, 1)) if (isOpen(month) && !isSkipped(month)) next = month;
  return { nextCut: next && monthText(next), canSkip: planMonths(firstCut, firstCut, limits).filter(isOpen).map(monthText) };
}

/** Everything that happened to a debt, the oldest first. What a run of the Owner's took is for others something that was taken on a day, without a run. */
function movesOf(user: RequestUser, payments: OwedRow['payments'], lines: OwedRow['payslipLines'], nameOf: (id: string) => string, dayOf: (at: Date) => string): OwedMoveDto[] {
  const seesAll = seesOwnersRuns(user);
  const nothing = { how: null, reference: null, reason: null, by: null, takenBack: null };
  const taken = lines.filter(({ amount }) => amount.gt(0)).map(({ amount, payslip: { forYear, forMonth, run } }) => {
    const isTold = seesAll || !run.ownerOnly;
    const at = run.reviewedAt ?? new Date(0);
    return {
      at, move: {
        ...nothing, id: null, what: 'TAKEN' as const, amount: money(amount), day: run.reviewedAt && dayOf(run.reviewedAt), month: isTold ? monthText(payMonth(forYear, forMonth).start) : null,
        run: isTold ? { id: run.id, month: monthText(payMonth(run.periodYear, run.periodMonth).start), isApproved: run.status !== 'REVIEW', ...(seesAll && { ownerOnly: run.ownerOnly }) } : null,
      },
    };
  });
  const others = payments.map(({ id, how, amount, paidOn, reference, reason, enteredById, enteredAt, takenBackById, takenBackAt, takenBackReason }) => ({
    at: enteredAt, move: {
      id, what: isClosing(how) ? how : ('PAID_BACK' as const), amount: money(amount), day: formatDay(paidOn), month: null, run: null, how: isClosing(how) ? null : how, reference, reason, by: nameOf(enteredById),
      takenBack: takenBackAt ? { by: nameOf(takenBackById!), at: takenBackAt.toISOString(), reason: takenBackReason! } : null,
    },
  }));
  return [...taken, ...others].sort((a, b) => a.at.getTime() - b.at.getTime()).map(({ move }) => move);
}

/** What is open comes before what is not, each by name, and of one person the oldest first. */
export const inList = (a: OwedDto, b: OwedDto): number =>
  Number(b.left !== '0.00') - Number(a.left !== '0.00') || a.employee.name.localeCompare(b.employee.name) || (a.givenOn ?? a.month!).localeCompare(b.givenOn ?? b.month!) || (a.id < b.id ? -1 : 1);
