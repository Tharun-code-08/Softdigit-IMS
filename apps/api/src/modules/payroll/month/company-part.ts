import type { PayslipLine, PayslipStatutory, Prisma } from '@prisma/client';
import { lawOn, type LawRow, TAMIL_NADU } from '../../hr-settings/law-values';
import { parseDay } from '../pay-lines';
import { money } from '../statutory/pay-view';
import { addUp, missedPfIn } from './finished';
import type { Statutory } from './statutory';

/** What a stored payslip says about PF, ESI and the taxes beside its lines. No database here. A payslip can have a row for each of several months. */
export type StatutoryRow = Omit<PayslipStatutory, 'payslipId' | 'companyId' | 'month'>;
export type GroupedLine = Pick<PayslipLine, 'amount' | 'detail' | 'wageGroup'>;

/** How it is stored. The columns of PF stay empty for somebody who is not in it, and so do those of ESI. */
export const statutoryRow = ({ wages, pf, esi, taxes, law }: Statutory) => ({
  wages, law, ...taxes,
  ...(pf && {
    pfCover: pf.cover.cover, pfEmployeeOn: pf.cover.employeeOn, pfEmployerOn: pf.cover.employerOn, pfWages: pf.wages, pensionWages: pf.pensionWages, insuranceWages: pf.insuranceWages,
    pfEmployee: pf.employee, pension: pf.pension, pfEmployer: pf.employer, insurance: pf.insurance,
  }),
  ...(esi && { esiWages: esi.wages, esiEmployee: esi.employee, esiEmployer: esi.employer }),
}) satisfies Partial<Prisma.PayslipStatutoryCreateManyInput>;

/**
 * What the company pays on top, for whoever reads the payslip. `missedPf`: for earlier months, with the share of the employee when
 * the company pays it.
 */
export type CompanyPart = { pf: string; pension: string; insurance: string; esi: string; welfareFund: string; missedPf: string; total: string };

/** For one payslip or several, null when none of them has a row: they were calculated by an older server. */
export function companyPart(rows: readonly StatutoryRow[], lines: readonly GroupedLine[]): CompanyPart | null {
  if (!rows.length) return null;
  const missedPf = addUp(missedPfIn(lines).flatMap(({ pension, employer, insurance, employee, paidBy }) => [pension, employer, insurance, paidBy === 'COMPANY' ? employee : null]));
  const [pf, pension, insurance, esi, welfareFund] = (['pfEmployer', 'pension', 'insurance', 'esiEmployer', 'welfareEmployer'] as const).map((column) => addUp(rows.map((row) => row[column])));
  return {
    pf: money(pf), pension: money(pension), insurance: money(insurance), esi: money(esi), welfareFund: money(welfareFund), missedPf: money(missedPf),
    total: money(addUp([pf, pension, insurance, esi, welfareFund, missedPf])),
  };
}

/** `above`: the part of the allowances above `percent` of both. */
export type CountedWages = { full: string; allowance: string; percent: number; above: string; counted: string };

/** How the wages for PF and ESI came about, by the law of then. Null for a payslip that an older server calculated. */
export function countedWages(rows: readonly StatutoryRow[], lines: readonly GroupedLine[], law: readonly LawRow[]): CountedWages | null {
  if (!rows.length) return null;
  const [full, allowance] = (['FULL', 'ALLOWANCE'] as const).map((group) => addUp(lines.filter(({ wageGroup }) => wageGroup === group).map(({ amount }) => amount)));
  const counted = addUp(rows.map(({ wages }) => wages));
  const { WAGES_ALLOWANCES: since } = rows[0].law as Statutory['law'];
  const { percent } = lawOn(law, 'WAGES_ALLOWANCES', TAMIL_NADU, parseDay(since!))!;
  return { full: money(full), allowance: money(allowance), percent, above: money(counted.minus(full)), counted: money(counted) };
}
