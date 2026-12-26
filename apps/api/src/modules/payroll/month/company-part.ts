import type { PayslipLine, PayslipStatutory, Prisma } from '@prisma/client';
import { lawOn, type LawRow, TAMIL_NADU } from '../../hr-settings/law-values';
import { parseDay } from '../pay-lines';
import { roundMoney } from '../../../common/utils/money';
import { money } from '../statutory/pay-view';
import { statutoryWages } from '../statutory/wages';
import { addUp, missedPfIn } from './finished';
import type { LineDetail } from './month-lines';
import type { Statutory } from './statutory';

/** What a stored payslip says about PF, ESI and the taxes beside its lines. No database here. A payslip can have a row for each of several months. */
export type StatutoryRow = Omit<PayslipStatutory, 'payslipId' | 'companyId' | 'month'>;
export type GroupedLine = Pick<PayslipLine, 'amount' | 'detail' | 'wageGroup'>;
const isArrears = ({ detail }: GroupedLine) => (detail as LineDetail | null)?.of === 'ARREARS';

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

/** How the wages for PF and ESI of the month itself came about, by the law of then. `rows`: those of that month. Null for a payslip without one: an older server calculated it, or it has nothing but arrears. Null also when these lines are not all: another run has paid some of the month. */
export function countedWages(rows: readonly StatutoryRow[], lines: readonly GroupedLine[], law: readonly LawRow[]): CountedWages | null {
  if (!rows.length) return null;
  const [full, allowance] = (['FULL', 'ALLOWANCE'] as const).map((group) => addUp(lines.filter((line) => line.wageGroup === group && !isArrears(line)).map(({ amount }) => amount)));
  const counted = addUp(rows.map(({ wages }) => wages));
  const { WAGES_ALLOWANCES: since } = rows[0].law as Statutory['law'];
  const percent = since && lawOn(law, 'WAGES_ALLOWANCES', TAMIL_NADU, parseDay(since))!.percent;
  if (!percent || !counted.eq(roundMoney(statutoryWages(full, allowance, percent)))) return null;
  return { full: money(full), allowance: money(allowance), percent, above: money(counted.minus(full)), counted: money(counted) };
}
