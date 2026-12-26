import { Prisma } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';
import { type LawKey, lawOn, type LawRow, lawSince, TAMIL_NADU } from '../../hr-settings/law-values';
import { wholeRupees } from '../dues/pf-fields';
import type { PayMonth } from '../month-pay';
import { formatDay } from '../pay-lines';
import { halfYearStart } from '../pay-months';
import { type Esi, esiOf, type Pf, type PfCover, pfOf } from '../statutory/contributions';
import { taxYearStart } from '../statutory/half-years';
import { money } from '../statutory/pay-view';
import { halfYearInWords, type TaxTake } from '../statutory/professional-tax';
import { statutoryWages } from '../statutory/wages';
import type { FundShares } from '../statutory/welfare-fund';
import { type MonthLine, NO_MARKS, sum } from './month-lines';

/** What a payslip says about PF, ESI, professional tax and the welfare fund. No database here. */

/** `professionalTax`: for the half-year of the month. `professionalTaxBefore`: for the one before it. */
export type Taxes = { professionalTax: Prisma.Decimal; professionalTaxBefore: Prisma.Decimal; welfareEmployee: Prisma.Decimal; welfareEmployer: Prisma.Decimal };
/**
 * `wages`: what counts. `pf`, `esi`: null for somebody who is not in it. `law`: the first day of each value that was used, but for
 * professional tax, whose lines say it: a payslip can hold two half-years.
 */
export type Statutory = { wages: Prisma.Decimal; pf: Pf | null; esi: Esi | null; taxes: Taxes; law: Partial<Record<LawKey, string>> };

const ALWAYS: LawKey[] = ['WAGES_ALLOWANCES', 'DEDUCTIONS_LIMIT'];
const FOR_PF: LawKey[] = ['PF_CEILING', 'PF_RATE', 'PF_PENSION', 'PF_INSURANCE'];
const FOR_ESI: LawKey[] = ['ESI_RATE', 'ESI_NO_SHARE'];
const FOR_FUND: LawKey[] = ['LWF_AMOUNT', 'LWF_WHO', 'LWF_DATES'];
const ZERO = new Prisma.Decimal(0);
export const NO_TAXES: Taxes = { professionalTax: ZERO, professionalTaxBefore: ZERO, welfareEmployee: ZERO, welfareEmployer: ZERO };

/** `fullMonth`: the wages of a whole month. The wages are rounded once, and PF and ESI both start from them. */
export function statutoryOf(lines: readonly MonthLine[], fullMonth: Prisma.Decimal, covers: { pf: PfCover; esi: boolean }, law: readonly LawRow[], lastDay: Date): Statutory {
  const [full, allowance] = (['FULL', 'ALLOWANCE'] as const).map((group) => sum(lines.filter(({ wageGroup }) => wageGroup === group).map(({ amount }) => amount)));
  const wages = roundMoney(statutoryWages(full, allowance, lawOn(law, 'WAGES_ALLOWANCES', TAMIL_NADU, lastDay)!.percent));
  const pf = pfOf(wages, covers.pf, law, lastDay);
  const esi = covers.esi ? esiOf(wages, fullMonth, law, lastDay) : null;
  return { wages, pf, esi, taxes: NO_TAXES, law: lawSince(law, [...ALWAYS, ...(pf ? FOR_PF : []), ...(esi ? FOR_ESI : [])], TAMIL_NADU, lastDay) };
}

/** What the employee pays. Without an amount there is no line. */
export function statutoryLines({ wages, pf, esi }: Statutory, law: readonly LawRow[], lastDay: Date): MonthLine[] {
  const line = (kind: 'PF' | 'ESI', amount: Prisma.Decimal, detail: MonthLine['detail']): MonthLine[] =>
    (amount.isZero() ? [] : [{ kind, source: 'RULE', componentId: null, inputId: null, owedId: null, name: kind, type: 'DEDUCTION', wageGroup: null, ...NO_MARKS, amount, detail }]);
  const lines: MonthLine[] = [];
  if (pf) {
    // The insurance is always on the ceiling.
    const on = pf.wages.gt(pf.insuranceWages) ? 'FULL_PAY' : wholeRupees(wages).gt(pf.wages) ? 'CEILING' : 'WAGES';
    lines.push(...line('PF', pf.employee, { of: 'PF', percent: lawOn(law, 'PF_RATE', TAMIL_NADU, lastDay)!.employee, wages: money(pf.wages), on }));
  }
  if (esi) lines.push(...line('ESI', esi.employee, { of: 'ESI', percent: lawOn(law, 'ESI_RATE', TAMIL_NADU, lastDay)!.employee, wages: money(esi.wages) }));
  return lines;
}

const isOfThisHalf = ({ tax }: TaxTake, month: PayMonth) => tax.halfYear.getTime() === halfYearStart(month.start).getTime();

/** The same with professional tax and the welfare fund. */
export function withTaxes(statutory: Statutory, takes: readonly TaxTake[], fund: FundShares | null, law: readonly LawRow[], month: PayMonth): Statutory {
  const taken = (ofThisHalf: boolean) => sum(takes.filter((take) => isOfThisHalf(take, month) === ofThisHalf).map(({ amount }) => amount));
  return {
    ...statutory,
    taxes: { professionalTax: taken(true), professionalTaxBefore: taken(false), welfareEmployee: fund?.employee ?? ZERO, welfareEmployer: fund?.employer ?? ZERO },
    law: { ...statutory.law, ...(fund && lawSince(law, FOR_FUND, TAMIL_NADU, month.end)) },
  };
}

/** A line for each half-year that something is taken for, the oldest first, and one for the welfare fund. */
export function taxLines(takes: readonly TaxTake[], fund: FundShares | null, law: readonly LawRow[], month: PayMonth): MonthLine[] {
  const line = { source: 'RULE', componentId: null, inputId: null, owedId: null, type: 'DEDUCTION', wageGroup: null, ...NO_MARKS } as const;
  const lines = takes.map((take): MonthLine => {
    const { halfYear, place, income, amount, taken, chosen } = take.tax;
    const { id, name, kind } = place!;
    return {
      ...line, kind: 'PROFESSIONAL_TAX', amount: take.amount, name: isOfThisHalf(take, month) ? 'Professional tax' : `Professional tax for ${halfYearInWords(halfYear)}`,
      detail: {
        of: 'PROFESSIONAL_TAX', halfYear: formatDay(halfYear), place: { id, name },
        ...(take.untold ? { income: null, amount: null, taken: null, chosen: false } : { income, amount, taken: taken && money(taken), chosen }),
        law: { ...lawSince(law, [`PT_${kind}`], TAMIL_NADU, halfYear), ...lawSince(law, ['PT_LIMIT'], TAMIL_NADU, taxYearStart(halfYear)) },
      },
    };
  });
  return [...lines, ...(fund?.employee.gt(0) ? [{ ...line, kind: 'WELFARE_FUND' as const, name: 'Welfare fund', amount: fund.employee, detail: null }] : [])];
}
