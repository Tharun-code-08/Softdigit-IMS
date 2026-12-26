import { Prisma } from '@prisma/client';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { type Employment, monthOf } from '../month-pay';
import { monthsLater, monthText } from '../pay-months';
import { loadCoverFacts, taxCompanyOf, taxPersonOf } from '../statutory/cover-facts';
import { taxYearStart } from '../statutory/half-years';
import { cutOf, halfYearTax, isSettled, payslipOf, takenFor } from '../statutory/professional-tax';
import { loadTaxFacts } from '../statutory/tax-facts';
import { lateCutDue } from './due-days';
import { type PtPart, untakenPart } from './tax-dues';

const ZERO = new Prisma.Decimal(0);

/** An approved payslip. `isOwners`: in a run of the Owner's, or the pay of the person is hidden. `tax`, `taxBefore`: for the half-year of the month, and for the one before it. */
export type PaidMonth = { month: Date; isOwners: boolean; hasPay: boolean; tax: Prisma.Decimal; taxBefore: Prisma.Decimal };

type Cut = { month: Date; isLate: boolean };
/**
 * The month whose pay the tax of a half-year has to come from: the first one with pay from the month of the cut on, or the last pay of
 * somebody who leaves before. Null: there was no such pay yet, so nothing is owed. `isLate`: there was no pay in the month of the cut.
 * `firstMonth`: of the new payroll, which does not know whether there was pay before it.
 */
export function dueCut({ joiningDate, exitDate }: Pick<Employment, 'joiningDate' | 'exitDate'>, paid: readonly Pick<PaidMonth, 'month' | 'hasPay'>[], cut: Date, firstMonth: Date): Cut | null {
  const months = paid.filter(({ hasPay }) => hasPay).map(({ month }) => month).sort((a, b) => a.getTime() - b.getTime());
  const month = months.find((one) => one >= cut || (!!exitDate && exitDate <= monthOf(one).end));
  if (!month) return null;
  const isKnown = cut >= firstMonth || (!!joiningDate && joiningDate > monthOf(cut).end);
  return { month, isLate: month > cut && isKnown };
}

/**
 * All professional tax that a company owes for these half-years: what approved payslips took, and what no pay took although it had to.
 * Both go by the same runs, the approved ones, so nothing is missing while another run is in review. `halfYears`: the oldest first.
 * `paid`: by the id of the person, all months. `payDay`: when the pay of a month is due.
 */
export async function owedTax(db: Prisma.TransactionClient, companyId: string, halfYears: readonly Date[], paid: ReadonlyMap<string, PaidMonth[]>, taken: readonly PtPart[], payDay: (month: Date) => Date): Promise<PtPart[]> {
  if (!halfYears.length || !paid.size) return [...taken];
  const employeeIds = [...paid.keys()];
  const [facts, taxes] = [await loadCoverFacts(db, companyId, employeeIds), await loadTaxFacts(db, companyId, halfYears[0], { employeeIds })];
  if (!facts.company.firstMonth) return [...taken];
  const company = taxCompanyOf(facts.company, taxes, facts.company.firstMonth);
  const keyOf = (employeeId: string, halfYear: Date) => `${employeeId} ${monthText(halfYear)}`;
  const lateDays = new Map<string, Date>();
  const untaken = facts.people.flatMap((one) => {
    const person = taxPersonOf(one, taxes);
    const months = paid.get(person.id)!;
    // What lies before the first half-year is not read with the payslips.
    const before = person.finishedTax.filter(({ month, isDraft }) => month < halfYears[0] && !isDraft);
    const approved = { ...person, finishedTax: [...before, ...months.map(({ month, tax, taxBefore }) => ({ month, tax, taxBefore, ptIncome: ZERO, taxablePay: ZERO }))] };
    return halfYears.flatMap((halfYear) => {
      const own = months.filter(({ month }) => month >= halfYear);
      const cut = cutOf(person, company, halfYear);
      const due = dueCut(person, own, cut, company.firstMonth);
      const tax = due && halfYearTax(person, company, halfYear);
      if (!tax) return [];
      // The run of the month of the cut can still be in review.
      const hadPay = payslipOf(person, cut)?.ptIncome.gt(0) ?? false;
      const rule = due.isLate && !hadPay && tax.place?.kind !== 'VILLAGE' ? lawOn(company.law, 'PT_LATE_CUT', TAMIL_NADU, due.month) : null;
      const lateDay = rule && lateCutDue(payDay(due.month), rule);
      if (lateDay) lateDays.set(keyOf(person.id, halfYear), lateDay);
      const year = taxYearStart(halfYear);
      const ofYear = [year, monthsLater(year, 6)].reduce((sum, half) => sum.plus(takenFor(approved, company, half) ?? 0), ZERO);
      const room = Prisma.Decimal.max(0, new Prisma.Decimal(lawOn(company.law, 'PT_LIMIT', TAMIL_NADU, year)!.yearly).minus(ofYear));
      const part = untakenPart({ ...tax, taken: takenFor(approved, company, halfYear) }, room, { employeeId: person.id, isOwners: isSettled(person, halfYear) || own.some(({ isOwners }) => isOwners) });
      return part ? [{ ...part, lateDay }] : [];
    });
  });
  return [...taken.map((part) => ({ ...part, lateDay: lateDays.get(keyOf(part.employeeId, part.halfYear)) ?? null })), ...untaken];
}
