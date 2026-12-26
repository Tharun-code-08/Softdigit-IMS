import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { loadLawValues } from '../../hr-settings/law-values';
import { byName } from '../../hr-setup-list/setup-facts';
import { finishedMonths } from '../finished-months';
import { checkedPayMonth, firstOpenMonth, setupMonth } from '../pay-months';
import { heldMonths } from '../run/held';
import { isLastWay, isOwners, seesOwnersRuns } from '../run/whose-month';
import { monthsInOwnersDrafts } from '../run/whose-month.loader';
import { later, openCovers, type CoverCompany } from './covers';
import { takenByOwner, type TaxCompany } from './professional-tax';
import type { TaxFacts } from './tax-facts';

type Tx = Prisma.TransactionClient;

const PERSON = {
  id: true, name: true, employeeCode: true, userId: true, payHiddenAt: true, payType: true,
  status: true, isActive: true, joiningDate: true, exitDate: true, dateOfBirth: true, shopId: true,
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
    // Only these can be held by another run than the one that the person belongs to now.
    heldMonths(db, companyId, { employeeId: ofPeople, OR: [{ run: { ownerOnly: true } }, { employee: { payHiddenAt: { not: null } } }] }),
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
  const isIn = (months: readonly Date[], month: Date) => months.some((one) => one.getTime() === month.getTime());
  /** Whether a month of a person is in the hands of the Owner. */
  const isOwnersMonth = ({ id, payHiddenAt }: { id: string; payHiddenAt: Date | null }) => (month: Date) => {
    const isHidden = payHiddenAt !== null;
    const taken = held.get(id)?.find((one) => one.month.getTime() === month.getTime());
    return isOwners({ isHidden, taken, isLastWay: isLastWay({ isHidden, inOwnersDraft: isIn(drafted.get(id) ?? [], month), isHrFinished: isIn(finished, month) }) });
  };
  /** The months that are finished for a person: by the run of HR or by that of the Owner's, whichever the month belongs to. */
  const finishedFor = (person: { id: string; payHiddenAt: Date | null }) =>
    [...finished, ...finishedByOwner].filter((month) => isIn(isOwnersMonth(person)(month) ? finishedByOwner : finished, month));
  const people = employees.map(({ salaryStructure, statutory, pfCovers, esiCovers, ...person }) => ({
    ...person,
    /** From which month on HR is asked about this person: the first one that no finished run holds for them, and whose run of their kind is not finished. */
    firstOpen: firstMonth && firstOpenMonth(firstMonth, [...finishedFor(person), ...(held.get(person.id) ?? []).map(({ month }) => month)]),
    isOwnersMonth: isOwnersMonth(person),
    statutory, disabilityFrom: statutory?.disabilityFrom ?? null, notPaidFrom: statutory?.notPaidFrom ?? null, pf: pfCovers, esi: esiCovers,
    entries: salaryStructure.map((line) => ({ ...line, endTypedOn: dayOf(line.endedAt), voidedOn: dayOf(line.voidedAt) })),
  })).sort(byName);
  return { company, people };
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

/** The first open month of a person for whoever asks. One that lies before that of the company is open in the Owner's own run, of which nobody else is told. */
export const openFor = (user: RequestUser, company: PayCompany, person: Pick<PayPerson, 'firstOpen'>): Pick<PayCompany, 'firstOpen'> =>
  ({ firstOpen: person.firstOpen && !seesOwnersRuns(user) ? later(person.firstOpen, company.firstOpen) : person.firstOpen });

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
