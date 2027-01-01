import type { EmployeeSecretKind, Prisma } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { checkInRuleOn } from '../../attendance/check-in-rule';
import { loadLinesOf } from '../../employees/account-store';
import type { AccountLine, Sealed } from '../../employees/bank-accounts';
import { openEmployeeSecret } from '../../employees/employee-secrets';
import { holidayOn, shopOn, workingPeriod } from '../../hr-setup/roster-day';
import type { Named } from '../../hr-setup-list/setup-facts';
import type { Note } from '../month/month-notes';
import type { MonthNow, RunNow } from '../month/month-now';
import type { LoadedPerson } from '../month/month.loader';
import { employedIn, runPage } from '../month/person-month';
import { pageMonth } from '../month/person-run';
import { monthOf, payMonth, type PayMonth } from '../month-pay';
import { dayAfter, dayBefore, formatDay } from '../pay-lines';
import { monthText } from '../pay-months';
import { holdOf } from '../payments/payment-lines';
import { loadHolds } from '../payments/payment-store';
import { RUN_OF_A_MONTH } from '../run-method';
import { groupBy } from '../run-staff';
import { runsNotThere } from '../seen-pay';
import { runsFrom } from '../setup/setup.loader';
import { loadCoverFacts } from '../statutory/cover-facts';
import { later, openCovers } from '../statutory/covers';
import { accountsOn, newAccounts } from './accounts';
import { whenChanged } from './changed-pay';
import type { SlipLine } from './compare';
import type { CheckedPerson, leftAfterReview, Reader } from './findings';
import { forMonthOf, type Held, heldMonths, linesOfMonthBefore, newestHeld } from './held';
import { FINISHED } from '../month/finished';
import { loadDues, loadPayDays } from './pay-day.loader';
import { type Numbers, sharedNumbers } from './shared-numbers';
import { seesOwnersRuns } from './whose-month';

type Tx = Prisma.TransactionClient;

/** What the two lists of a check are made from. `leftLater`: what leftAfterReview takes. */
type CheckFacts = {
  people: CheckedPerson[];
  /** Whoever is left out of the run, with what it says about them. */
  leftOut: { person: Named; notes: Note[] }[];
  /** Whoever has nothing but arrears in the run, with what holds them. */
  heldArrears: { person: Named; hold: NonNullable<CheckedPerson['hold']> }[];
  leftLater: { person: Named; lastDay: Date; paid: Parameters<typeof leftAfterReview>[2] }[];
  since: Date | null;
  salaryChanged: Named[];
  /** Whose pay was changed after the review of the run itself. */
  changedAfterReview: Named[];
  comparedWith: string | null;
  unread: number;
};

const named = ({ id, name }: Named): Named => ({ id, name });
const ID_NUMBERS = { pan: 'PAN', idNumber: 'ID_PROOF', uan: 'UAN', esiNumber: 'ESI_NUMBER' } as const satisfies Partial<Record<keyof Numbers, EmployeeSecretKind>>;

/**
 * Everything about the people of a run beside what calculating it gives now, in as many queries for 200 of them as for 3. `slips`: the
 * lines of the stored payslips. People whose pay is hidden from the reader are taken out first, so that nothing here is about them,
 * and what the reader may not know is not even read.
 */
export async function loadCheck(db: Tx, user: RequestUser, run: RunNow, now: MonthNow, slips: ReadonlyMap<string, SlipLine[]>, reader: Reader, hasAttendance: boolean): Promise<CheckFacts> {
  const { id: runId, companyId, ownerOnly, type } = run;
  const { month } = now;
  const monthBefore = monthOf(dayBefore(month.start));
  const isShown = ({ person }: { person: LoadedPerson }) => !isPayHiddenFrom(user, person);
  const pointsOf = new Map(now.points.map(({ person, notes }) => [person.id, notes]));
  const isMonthly = type === 'MONTHLY';
  const ofPeople = [...groupBy(now.included, ({ person }) => person.id).values()];
  const hasMonth = (slips: MonthNow['included']) => slips.some(({ holdsMonth }) => holdsMonth);
  const inRun = isMonthly ? ofPeople.filter(hasMonth) : ofPeople;
  // They are looked at in the run that has the month. Here is only said that their payment is held.
  const onlyArrears = (isMonthly ? ofPeople : []).filter((slips) => !hasMonth(slips)).map(([slip]) => slip).filter(isShown).map(({ person }) => person);
  const inMonth = [
    ...inRun.map((slips) => ({ person: slips[0].person, notes: [...slips.flatMap(({ notes }) => notes), ...(pointsOf.get(slips[0].person.id) ?? [])], problem: null, holdsMonths: slips.flatMap((slip) => (slip.holdsMonth ? [slip.month] : [])) })),
    ...now.left.map(({ person, problem }) => ({ person, notes: [], problem, holdsMonths: [] })),
  ].filter(isShown);
  const leftOut = now.points.filter((one) => one.isLeftOut && isShown(one)).map(({ person, notes }) => ({ person: named(person), notes }));
  const ids = inMonth.map(({ person }) => person.id);
  const seesAll = seesOwnersRuns(user);
  const notThere = await runsNotThere(db, user, { companyId });
  const [everybody, held, last, timeZone, covers, heldBefore, holds, leaverRuns, dueOf] = await Promise.all([
    db.employee.findMany({
      where: { companyId },
      select: {
        id: true, name: true, phone: true, dateOfBirth: true, shopId: true, joiningDate: true, exitDate: true, status: true, isActive: true, payHiddenAt: true,
        homeShops: { select: { validFrom: true, shopId: true } }, lastDays: { where: { takenBackAt: null }, select: { enteredAt: true } },
      },
    }),
    newestHeld(db, companyId, month.start, seesAll, runId),
    db.payrollRun.findFirst({
      where: { companyId, ...RUN_OF_A_MONTH, ownerOnly, status: { not: 'DRAFT' }, NOT: runsFrom(month.start), id: { notIn: [...notThere] } }, orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }],
      select: { id: true, periodYear: true, periodMonth: true, reviewedAt: true },
    }),
    companyTimeZone(db, companyId),
    loadCoverFacts(db, companyId, ids),
    heldMonths(db, companyId, { employeeId: { in: ids }, runId: { not: runId }, ...forMonthOf(monthBefore.start) }),
    loadHolds(db, companyId, [...ids, ...onlyArrears.map(({ id }) => id)]),
    db.payrollRun.findMany({ where: { companyId, ...FINISHED, type: 'LEAVER', ...(seesAll ? {} : { ownerOnly: false }) }, select: { lastDay: true, people: { select: { employeeId: true } } } }),
    loadDues(db, companyId, [run]),
  ]);
  const visible = everybody.filter((person) => !isPayHiddenFrom(user, person));
  const heldBy = ids.flatMap((id) => held.get(id) ?? []);
  const oldest = heldBy.reduce((first, one) => (one.month < first ? one.month : first), month.start);
  const [payDays, linesBefore] = await Promise.all([loadPayDays(db, companyId, oldest, month.start), linesOfMonthBefore(db, held, month.start)]);
  // As freezeRun prints the account.
  const [due, today] = [dueOf(run), businessDate(new Date(), timeZone)];
  const accountDay = due ? later(due, today) : today;
  const hasLeaverRun = ({ id, exitDate }: { id: string; exitDate: Date | null }) => !!exitDate && leaverRuns.some(({ lastDay, people: of }) => lastDay?.getTime() === exitDate.getTime() && of.some(({ employeeId }) => employeeId === id));

  const isInMonth = new Set(ids);
  // Whoever has left before the month shares nothing with anybody any more.
  const compared = visible.filter((person) => isInMonth.has(person.id) || workingPeriod(person, month.start, null));
  const { accountsOf, sharedBy, unread } = await loadNumbers(db, companyId, compared, accountDay, reader.numbers);
  const isNeverIn = reader.attendance && hasAttendance ? await loadNeverIn(db, companyId, ids) : () => false;

  const recordOf = new Map(visible.map((person) => [person.id, person]));
  const coversOf = new Map(covers.people.map((person) => [person.id, person]));
  const comparedWith = last && payMonth(last.periodYear, last.periodMonth).start.getTime() === monthBefore.start.getTime() ? monthText(monthBefore.start) : null;

  // Somebody who was hidden or shown since then is compared with the payslip of the other run.
  const beforeOf = (person: LoadedPerson): CheckedPerson['before'] => {
    const lines = linesBefore.get(person.id);
    if (lines) return lines;
    // To others that month is the Owner's, and nothing is said of it.
    return isMonthly && comparedWith && !heldBefore.has(person.id) && employedIn(person, monthBefore) ? 'MISSING' : null;
  };
  const newAccountsOf = (id: string): CheckedPerson['newAccounts'] => {
    const one = held.get(id);
    if (!one?.reviewedAt) return [];
    return newAccounts(accountsOf(id), { at: one.reviewedAt, on: businessDate(one.reviewedAt, timeZone), due: payDays.dueOf(one.month) }, accountDay);
  };
  // Without any decision the person has no payslip, and the reason says so.
  const openCoversOf = (id: string): CheckedPerson['openCovers'] => {
    const person = coversOf.get(id)!;
    const { pf, esi } = openCovers(person, covers.company, month.start, month.start);
    return [...(pf && person.pf.length ? (['PF'] as const) : []), ...(esi && person.esi.length ? (['ESI'] as const) : [])];
  };

  const holdFor = ({ id }: LoadedPerson, months: readonly Date[], pageOf: (of: Date) => PayMonth): CheckedPerson['hold'] => {
    const hold = holdOf(holds.get(id) ?? [], { id: runId, type, month: month.start }, months);
    return hold && { id: hold.id, month: hold.month, link: runPage({ id }, hold.runId ? month : pageOf(hold.month), 'Inputs') };
  };
  const heldArrears = onlyArrears.flatMap((person) => {
    // The month, with what is typed for it, is in the run of HR.
    const hold = holdFor(person, [], monthOf);
    return hold ? [{ person: named(person), hold }] : [];
  });

  const people = inMonth.map(({ person, notes, problem, holdsMonths }): CheckedPerson => {
    const { id, name, joiningDate, exitDate } = person;
    const { homeShops, shopId, dateOfBirth } = recordOf.get(id)!;
    // As loadRoster does it: without lines the shop of the record holds on every day.
    const home = { homeShops: homeShops.length ? homeShops : [{ validFrom: null, shopId }] };
    const employed = employedIn(person, month);
    let holidays = 0;
    if (employed) for (let day = employed.first; day <= employed.last; day = dayAfter(day)) if (holidayOn(payDays.holidays, shopOn(home, day), day)) holidays += 1;
    return {
      id, name, joiningDate, exitDate, problem, notes, holidays, lines: slips.get(id) ?? null, isOtherRun: !isMonthly, hasLeaverRun: hasLeaverRun(person), openCovers: openCoversOf(id), before: beforeOf(person),
      hasAccount: !reader.numbers || accountsOn(accountsOf(id), accountDay).length > 0, newAccounts: newAccountsOf(id), shared: sharedBy.get(id) ?? [],
      hold: holdFor(person, holdsMonths, (of) => pageMonth(now, { month, ownerOnly }, of)),
      neverCheckedIn: !!employed && isNeverIn({ id, dateOfBirth, shop: shopOn(home, employed.last) }, employed.last, month.start),
    };
  });

  const leftLater = (isMonthly ? visible : []).flatMap((person) => {
    const one = held.get(person.id);
    if (!one || one.runId !== last?.id || isInMonth.has(person.id) || !person.exitDate || person.exitDate >= month.start || hasLeaverRun(person)) return [];
    return isLater(person.exitDate, person.lastDays[0]?.enteredAt, one) ? [{ person: named(person), lastDay: person.exitDate, paid: { month: one.month, days: one.days } }] : [];
  });
  const changed = covers.people.map((person) => ({ person: named(person), ...whenChanged(person.entries, { last: held.get(person.id)?.reviewedAt ?? null, own: run.reviewedAt }) }));
  const [salaryChanged, changedAfterReview] = [changed.filter(({ since }) => since), changed.filter(({ afterReview }) => afterReview)].map((some) => some.map(({ person }) => person));
  return { people, leftOut, heldArrears, leftLater, since: last?.reviewedAt ?? null, salaryChanged, changedAfterReview, comparedWith, unread };
}

/** Whether a payslip was sent for review without this last day. That of the payroll of before does not say what it knew, so there the time counts at which the day was entered. */
const isLater = (lastDay: Date, enteredAt: Date | undefined, { method, reviewedAt, lastDay: known }: Held): boolean =>
  (method === 'FULL' ? formatDay(lastDay) !== known : !!enteredAt && !!reviewedAt && enteredAt > reviewedAt);

type WithPhone = Named & { phone: string | null };

/** The accounts of these people, and who shares a number with whom. Without `mayRead` only the mobile numbers are compared. `unread`: how many people have a number that does not open. */
async function loadNumbers(db: Tx, companyId: string, people: readonly WithPhone[], day: Date, mayRead: boolean) {
  const ids = people.map(({ id }) => id);
  const accounts: Map<string, AccountLine[]> = mayRead ? await loadLinesOf(db, companyId, ids) : new Map();
  const secrets = mayRead ? await db.employeeSecret.findMany({ where: { companyId, employeeId: { in: ids }, kind: { in: Object.values(ID_NUMBERS) } } }) : [];
  const secretsOf = groupBy(secrets, ({ employeeId }) => employeeId);
  const accountsOf = (id: string) => accounts.get(id) ?? [];

  const unread = new Set<string>();
  const opened = (employeeId: string, kind: EmployeeSecretKind, sealed: Sealed | null | undefined): string | null => {
    if (!sealed) return null;
    try {
      return openEmployeeSecret({ ...sealed, companyId, employeeId, kind });
    } catch {
      // One number that does not open must not stop the run. The page says how many people it is about.
      unread.add(employeeId);
      return null;
    }
  };
  const numbers = people.map(({ id, name, phone }): Numbers => {
    const holding = accountsOn(accountsOf(id), day);
    const numberOf = (kind: EmployeeSecretKind) => opened(id, kind, secretsOf.get(id)?.find((secret) => secret.kind === kind));
    return {
      id, name, phone, account: opened(id, 'BANK_ACCOUNT', holding.find(({ way }) => way === 'BANK')?.sealed), upi: holding.find(({ way }) => way === 'UPI')?.upiId ?? null,
      pan: numberOf(ID_NUMBERS.pan), idNumber: numberOf(ID_NUMBERS.idNumber), uan: numberOf(ID_NUMBERS.uan), esiNumber: numberOf(ID_NUMBERS.esiNumber),
    };
  });
  return { accountsOf, sharedBy: sharedNumbers(numbers), unread: unread.size };
}

/** Who had to check in by phone on their last day in the month, in a shop that had attendance before it, and has never done it. A check-in that was refused is one too. */
async function loadNeverIn(db: Tx, companyId: string, ids: string[]) {
  const [shops, rules, without] = await Promise.all([
    db.hrShopRules.findMany({ where: { companyId, attendanceFrom: { not: null } }, select: { shopId: true, attendanceFrom: true } }),
    db.hrPersonCheckInRule.findMany({ where: { companyId, employeeId: { in: ids } }, select: { employeeId: true, validFrom: true, way: true, outside: true } }),
    db.employee.findMany({ where: { companyId, id: { in: ids }, punches: { none: {} } }, select: { id: true } }),
  ]);
  const since = new Map(shops.map(({ shopId, attendanceFrom }) => [shopId, attendanceFrom!]));
  const rulesOf = groupBy(rules, ({ employeeId }) => employeeId);
  const isWithout = new Set(without.map(({ id }) => id));
  return ({ id, dateOfBirth, shop }: { id: string; dateOfBirth: Date | null; shop: string | null }, lastDay: Date, month: Date): boolean => {
    const from = shop && since.get(shop);
    if (!from || from >= month || !isWithout.has(id)) return false;
    return checkInRuleOn((rulesOf.get(id) ?? []).map((rule) => ({ ...rule, shopIds: [] })), dateOfBirth, lastDay).way === 'PHONE';
  };
}
