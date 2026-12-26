import { Prisma } from '@prisma/client';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { loadCoverFacts, taxCompanyOf, taxPersonOf } from '../statutory/cover-facts';
import { taxYearStart } from '../statutory/half-years';
import { cutOf, halfYearTax, takenFor } from '../statutory/professional-tax';
import { loadTaxFacts } from '../statutory/tax-facts';
import { monthsLater } from '../pay-months';
import { type PtPart, untakenPart } from './tax-dues';

/** A salary month with an approved payslip. `isOwners`: in a run of the Owner's, or the pay of the person is hidden. */
export type PaidMonth = { month: Date; isOwners: boolean };

/**
 * Professional tax that a company owes although no pay took it: of people who had an approved payslip from the month of the cut on.
 * `halfYears`: the oldest first. `paid`: by the id of the person.
 */
export async function untakenTax(db: Prisma.TransactionClient, companyId: string, halfYears: readonly Date[], paid: ReadonlyMap<string, PaidMonth[]>): Promise<PtPart[]> {
  if (!halfYears.length || !paid.size) return [];
  const employeeIds = [...paid.keys()];
  const [facts, taxes] = [await loadCoverFacts(db, companyId, employeeIds), await loadTaxFacts(db, companyId, halfYears[0], { employeeIds })];
  if (!facts.company.firstMonth) return [];
  const company = taxCompanyOf(facts.company, taxes, facts.company.firstMonth);
  return facts.people.flatMap((one) => {
    const person = taxPersonOf(one, taxes);
    return halfYears.flatMap((halfYear) => {
      const since = paid.get(person.id)!.filter(({ month }) => month >= halfYear);
      if (!since.length) return [];
      const cut = cutOf(person, company, halfYear);
      const tax = since.some(({ month }) => month >= cut) ? halfYearTax(person, company, halfYear) : null;
      if (!tax) return [];
      const year = taxYearStart(halfYear);
      const taken = [year, monthsLater(year, 6)].reduce((sum, half) => sum.plus(takenFor(person, company, half) ?? 0), new Prisma.Decimal(0));
      const room = Prisma.Decimal.max(0, new Prisma.Decimal(lawOn(company.law, 'PT_LIMIT', TAMIL_NADU, year)!.yearly).minus(taken));
      return untakenPart(tax, room, { employeeId: person.id, isOwners: since.some(({ isOwners }) => isOwners) }) ?? [];
    });
  });
}
