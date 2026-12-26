import type { Prisma } from '@prisma/client';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { loadLawValues } from '../../hr-settings/law-values';
import { byName } from '../../hr-setup-list/setup-facts';
import { finishedMonths } from '../finished-months';
import { checkedPayMonth, firstOpenMonth, setupMonth } from '../pay-months';
import { openCovers, type CoverCompany } from './covers';
import type { TaxCompany } from './professional-tax';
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
  const [payroll, finished, law, parts, timeZone, employees] = await Promise.all([
    db.hrPayroll.findUnique({ where: { companyId } }),
    finishedMonths(db, companyId),
    loadLawValues(db),
    db.salaryComponent.findMany({ where: { companyId }, select: { id: true, name: true, type: true, wageGroup: true, percentOfId: true } }),
    companyTimeZone(db, companyId),
    db.employee.findMany({ where: { companyId, ...(employeeIds && { id: { in: employeeIds } }) }, select: PERSON }),
  ]);
  const dayOf = (at: Date | null) => at && businessDate(at, timeZone);
  const company = {
    parts: new Map(parts.map((part) => [part.id, part])), law, firstMonth: payroll?.firstMonth ?? null, defaultShopId: payroll?.defaultShopId ?? null,
    firstOpen: payroll?.firstMonth ? firstOpenMonth(payroll.firstMonth, finished) : null,
    pfSince: payroll?.pfSince ?? null, esiSince: payroll?.esiSince ?? null,
  } satisfies CoverCompany & { firstMonth: Date | null; firstOpen: Date | null; defaultShopId: string | null };
  const people = employees.map(({ salaryStructure, statutory, pfCovers, esiCovers, ...person }) => ({
    ...person, statutory, disabilityFrom: statutory?.disabilityFrom ?? null, notPaidFrom: statutory?.notPaidFrom ?? null, pf: pfCovers, esi: esiCovers,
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
    const { pf, esi } = openCovers(person, company, month, month);
    return pf || esi;
  });
}

/** The month from which on HR is asked: the first one of the new payroll without a finished run, and while there is no start the one that a page asks for. */
export function monthAsked({ firstOpen }: PayCompany, asked: string | undefined, today: Date): Date {
  const month = asked === undefined ? null : checkedPayMonth('month', asked, today);
  return firstOpen ?? month ?? setupMonth(null, today);
}

/** The same person and company with what professional tax needs beside it. `month`: the one that a page is about, which is the first month while there is no start. */
export const taxPersonOf = (person: PayPerson, taxes: TaxFacts) => ({ ...person, ...taxes.of(person), isFree: !!person.statutory?.ptFreeReason });
export const taxCompanyOf = ({ law, defaultShopId, firstMonth }: PayCompany, { shops }: TaxFacts, month: Date): TaxCompany => ({ law, defaultShopId, shops, firstMonth: firstMonth ?? month });
