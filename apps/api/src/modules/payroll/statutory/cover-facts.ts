import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { loadLawValues } from '../../hr-settings/law-values';
import { byName } from '../../hr-setup-list/setup-facts';
import { finishedMonths } from '../finished-months';
import { isOwedIn } from '../month/whose-months';
import { checkedPayMonth, firstOpenMonth, monthsLater, setupMonth } from '../pay-months';
import { heldMonths } from '../run/held';
import { isLastWay, isOwners, seesOwnersRuns } from '../run/whose-month';
import { monthsInOwnersDrafts } from '../run/whose-month.loader';
import { later, openCovers, type CoverCompany } from './covers';
import { takenByOwner, type TaxCompany } from './professional-tax';
import type { TaxFacts } from './tax-facts';

type Tx = Prisma.TransactionClient;

const PERSON = {
  id: true, name: true, employeeCode: true, userId: true, payHiddenAt: true, payType: true,
  status: true, isActive: true, joiningDate: true, exitDate: true, dateOfBirth: true, shopId: true, createdAt: true,
  statutory: true, pfCovers: true, esiCovers: true,
  // All of them: a line that was taken out or replaced says what was known on an earlier day.
  salaryStructure: {
    select: {
      id: true, componentId: true, unit: true, amount: true, payType: true, effectiveFrom: true, createdAt: true, typedOn: true, endedOn: true, endedAt: true, voidedAt: true,
      createdById: true,
    },
  },
} satisfies Prisma.EmployeeSelect;

/** What decides who is in PF and in ESI: of the company, and of everybody or only of these people. */
export async function loadCoverFacts(db: Tx, companyId: string, employeeIds?: string[]) {
  const ofPeople = employeeIds && { in: employeeIds };
  const [payroll, finished, finishedByOwner, held, drafted, law, parts, timeZone, employees] = await Promise.all([
    db.hrPayroll.findUnique({ where: { companyId } }),
    finishedMonths(db, companyId),
    finishedMonths(db, companyId, true),
    heldMonths(db, companyId, { employeeId: ofPeople, holdsMonth: { not: null } }),
    monthsInOwnersDrafts(db, companyId, { employeeId: ofPeople }),
    loadLawValues(db),
    db.salaryComponent.findMany({ where: { companyId }, select: { id: true, name: true, type: true, wageGroup: true, percentOfId: true } }),
    companyTimeZone(db, companyId),
    db.employee.findMany({ where: { companyId, id: ofPeople }, select: PERSON }),
  ]);
  const dayOf = (at: Date | null) => at && businessDate(at, timeZone);
  const firstMonth = payroll?.firstMonth ?? null;
  const company = {
    parts: new Map(parts.map((part) => [part.id, part])), law, firstMonth, defaultShopId: payroll?.defaultShopId ?? null,
    firstOpen: firstMonth && firstOpenMonth(firstMonth, finished),
    pfSince: payroll?.pfSince ?? null, esiSince: payroll?.esiSince ?? null,
  } satisfies CoverCompany & { firstMonth: Date | null; firstOpen: Date | null; defaultShopId: string | null };
  // Up to this month a run can have what later ones look at again. After it nothing is paid yet.
  const lastFinished = [...finished, ...finishedByOwner].reduce<Date | null>((last, month) => later(month, last), null);
  const isIn = (months: readonly Date[], month: Date) => months.some((one) => one.getTime() === month.getTime());
  /** Whether a month of a person is in the hands of the Owner. */
  const isOwnersMonth = ({ id, payHiddenAt }: { id: string; payHiddenAt: Date | null }) => (month: Date) => {
    const isHidden = payHiddenAt !== null;
    const taken = held.get(id)?.find((one) => one.month.getTime() === month.getTime());
    return isOwners({ isHidden, taken, isLastWay: isLastWay({ isHidden, inOwnersDraft: isIn(drafted.get(id) ?? [], month), isHrFinished: isIn(finished, month) }) });
  };
  const people = employees.map(({ salaryStructure, statutory, pfCovers, esiCovers, createdAt, ...person }) => {
    const notPaidFrom = statutory?.notPaidFrom ?? null;
    const owed = { ...person, notPaidFrom, addedIn: person.joiningDate ? null : monthsLater(businessDate(createdAt, timeZone), 0) };
    const taken = (held.get(person.id) ?? []).map(({ month }) => month);
    // The run of HR is finished without them, so only a draft of the Owner's can still take these.
    const onlyOwners = (drafted.get(person.id) ?? []).filter(isOwnersMonth(person));
    return {
      ...person,
      /** From which month on somebody is asked about this person: the first one that the payroll owes them and no finished run holds. */
      firstOpen: firstMonth && firstUnpaid(owed, firstMonth, taken, lastFinished),
      /** The same for everybody but the Owner, without what a draft of the Owner's still pays. */
      firstOpenToOthers: firstMonth && firstUnpaid(owed, firstMonth, [...taken, ...onlyOwners], lastFinished),
      isOwnersMonth: isOwnersMonth(person),
      statutory, disabilityFrom: statutory?.disabilityFrom ?? null, notPaidFrom, pf: pfCovers, esi: esiCovers,
      entries: salaryStructure.map((line) => ({ ...line, endTypedOn: dayOf(line.endedAt), voidedOn: dayOf(line.voidedAt) })),
    };
  }).sort(byName);
  return { company, people };
}
/** `lastFinished`: the last month that has a finished run. A month that the payroll does not owe the person is no open one. */
function firstUnpaid(person: Parameters<typeof isOwedIn>[0], firstMonth: Date, held: readonly Date[], lastFinished: Date | null): Date {
  let month = firstMonth;
  while (lastFinished && month <= lastFinished && (held.some((one) => one.getTime() === month.getTime()) || !isOwedIn(person, month))) month = monthsLater(month, 1);
  return month;
}
type Facts = Awaited<ReturnType<typeof loadCoverFacts>>;
export type PayCompany = Facts['company'];
export type PayPerson = Facts['people'][number];

/** Everybody about whose PF or ESI of a month nobody has decided yet, by name, with the mark for hidden pay. */
export async function loadUndecided(db: Tx, companyId: string, month: Date): Promise<Pick<PayPerson, 'id' | 'name' | 'payHiddenAt'>[]> {
  const { company, people } = await loadCoverFacts(db, companyId);
  return people.filter((person) => {
    if (person.firstOpen && person.firstOpen > month) return false;
    const { pf, esi } = openCovers(person, company, month, month);
    return pf || esi;
  });
}

/** The first open month of a person for whoever asks. It can lie before that of the company: a later run pays a month that is finished without the person. */
export const openFor = (user: RequestUser, { firstOpen, firstOpenToOthers }: Pick<PayPerson, 'firstOpen' | 'firstOpenToOthers'>): Pick<PayCompany, 'firstOpen'> =>
  ({ firstOpen: seesOwnersRuns(user) ? firstOpen : firstOpenToOthers });

/** The month from which on HR is asked about the company or about a person: the first open one, and while there is no start the one that a page asks for. */
export function monthAsked({ firstOpen }: Pick<PayCompany, 'firstOpen'>, asked: string | undefined, today: Date): Date {
  const month = asked === undefined ? null : checkedPayMonth('month', asked, today);
  return firstOpen ?? month ?? setupMonth(null, today);
}

/** The same person and company with what professional tax needs beside it. `month`: the one that a page is about, which is the first month while there is no start. */
export const taxPersonOf = (person: PayPerson, taxes: TaxFacts) => ({ ...person, ...taxes.of(person, person.payHiddenAt !== null), isFree: !!person.statutory?.ptFreeReason });
/** What the runs of the Owner's took of a half-year, also while the pay is hidden. Then a draft has taken nothing yet. */
export const ownRunsTook = (person: PayPerson, taxes: TaxFacts, halfYear: Date) => {
  const { finishedTax } = taxes.of(person, false);
  return takenByOwner({ finishedTax: person.payHiddenAt ? finishedTax.filter(({ isDraft }) => !isDraft) : finishedTax }, halfYear);
};
export const taxCompanyOf = ({ law, defaultShopId, firstMonth }: PayCompany, { shops }: TaxFacts, month: Date): TaxCompany => ({ law, defaultShopId, shops, firstMonth: firstMonth ?? month });
