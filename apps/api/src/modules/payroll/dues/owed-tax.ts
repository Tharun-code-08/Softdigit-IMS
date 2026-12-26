import { Prisma } from '@prisma/client';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { type Employment, monthOf } from '../month-pay';
import { monthsLater, monthText } from '../pay-months';
import { loadCoverFacts, taxCompanyOf, taxPersonOf } from '../statutory/cover-facts';
import { taxYearStart } from '../statutory/half-years';
import { cutOf, type FinishedTax, halfYearTax, isSettled, takenFor } from '../statutory/professional-tax';
import { loadTaxFacts } from '../statutory/tax-facts';
import { lateCutDue } from './due-days';
import { type PtPart, untakenPart } from './tax-dues';

const ZERO = new Prisma.Decimal(0);

/** An approved payslip. `run`: the month of the run that pays it, which can be a later one. `isOwners`: in a run of the Owner's, or the pay of the person is hidden. `isExtra`: of an extra run, which never takes this tax. `tax`, `taxBefore`: for the half-year of the month, and for the one before it. */
export type PaidMonth = { month: Date; run: Date; isOwners: boolean; isExtra: boolean; hasPay: boolean; tax: Prisma.Decimal; taxBefore: Prisma.Decimal };

type Cut = { month: Date; isLate: boolean };
/**
 * The month whose pay the tax of a half-year has to come from: the first one with pay from the month of the cut on, or the last pay of
 * somebody who leaves before. Once the month of the last day is approved without pay, no pay can come any more, and it is that month.
 * Null: nothing is owed yet. The answer has the month of the run with which that pay came. `isLate`: there was no pay with the month of
 * the cut, and it came afterwards. An extra run counts for none of this: the monthly or the leaver run still takes the tax. `firstMonth`: of the new payroll, which does not know whether there was pay before it.
 */
export function dueCut({ joiningDate, exitDate }: Pick<Employment, 'joiningDate' | 'exitDate'>, paid: readonly Pick<PaidMonth, 'month' | 'run' | 'isExtra' | 'hasPay'>[], cut: Date, firstMonth: Date): Cut | null {
  const inOrder = paid.filter(({ isExtra }) => !isExtra).sort((a, b) => a.month.getTime() - b.month.getTime() || a.run.getTime() - b.run.getTime());
  const isLast = (month: Date) => !!exitDate && exitDate <= monthOf(month).end;
  const pay = inOrder.find((one) => one.hasPay && (one.month >= cut || isLast(one.month)));
  if (!pay) {
    const last = inOrder.find((one) => isLast(one.month));
    return last ? { month: last.month, isLate: false } : null;
  }
  const isKnown = cut >= firstMonth || (!!joiningDate && joiningDate > monthOf(cut).end);
  return { month: pay.run, isLate: pay.run > cut && isKnown };
}

/** What was taken of a person, each month once: `months` are the approved payslips from `readFrom` on, and only what lies before comes from `finished`. */
export const eachOnce = (finished: readonly FinishedTax[], months: readonly Pick<PaidMonth, 'month' | 'tax' | 'taxBefore'>[], readFrom: Date): FinishedTax[] => [
  ...finished.filter(({ month, isDraft }) => month < readFrom && !isDraft), ...months.map(({ month, tax, taxBefore }) => ({ month, tax, taxBefore, ptIncome: ZERO, taxablePay: ZERO })),
];

type Read = {
  /** The first month whose payslips are read. */
  from: Date;
  /** By the id of the person, all months. */
  paid: ReadonlyMap<string, PaidMonth[]>;
  /** What approved payslips took. */
  taken: readonly PtPart[];
  /** When the pay of a month is due. */
  payDay: (month: Date) => Date;
  /** Whether a run of a month, or one with the pay of the person for it, is a draft or in review, as whoever sees the tax may know it. */
  isOpen: (employeeId: string, month: Date, isOwners: boolean) => boolean;
};
/**
 * All professional tax that a company owes for these half-years: what approved payslips took, and what no pay took although it had to.
 * Both go by the same runs, the approved ones, so nothing is missing while another run is in review. `halfYears`: the oldest first.
 */
export async function owedTax(db: Prisma.TransactionClient, companyId: string, halfYears: readonly Date[], { from, paid, taken, payDay, isOpen }: Read): Promise<PtPart[]> {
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
    const approved = { ...person, finishedTax: eachOnce(person.finishedTax, months, from) };
    return halfYears.flatMap((halfYear) => {
      const own = months.filter(({ month }) => month >= halfYear);
      const cut = cutOf(person, company, halfYear);
      const due = dueCut(person, own, cut, company.firstMonth);
      const tax = due && halfYearTax(person, company, halfYear);
      if (!tax) return [];
      const isOwners = isSettled(person, halfYear) || own.some((one) => one.isOwners);
      // While a run of the month of the cut is open, nobody can say that there was no pay in it.
      const rule = due.isLate && !isOpen(person.id, cut, isOwners) && tax.place?.kind !== 'VILLAGE' ? lawOn(company.law, 'PT_LATE_CUT', TAMIL_NADU, due.month) : null;
      const lateDay = rule && lateCutDue(payDay(due.month), rule);
      if (lateDay) lateDays.set(keyOf(person.id, halfYear), lateDay);
      const year = taxYearStart(halfYear);
      const ofYear = [year, monthsLater(year, 6)].reduce((sum, half) => sum.plus(takenFor(approved, company, half) ?? 0), ZERO);
      const room = Prisma.Decimal.max(0, new Prisma.Decimal(lawOn(company.law, 'PT_LIMIT', TAMIL_NADU, year)!.yearly).minus(ofYear));
      const part = untakenPart({ ...tax, taken: takenFor(approved, company, halfYear) }, room, { employeeId: person.id, isOwners });
      return part ? [{ ...part, lateDay }] : [];
    });
  });
  return [...taken.map((part) => ({ ...part, lateDay: lateDays.get(keyOf(part.employeeId, part.halfYear)) ?? null })), ...untaken];
}
