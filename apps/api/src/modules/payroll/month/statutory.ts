import type { Prisma } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';
import { type LawKey, lawOn, type LawRow, lawSince, TAMIL_NADU } from '../../hr-settings/law-values';
import { wholeRupees } from '../dues/pf-fields';
import { type Esi, esiOf, type Pf, type PfCover, pfOf } from '../statutory/contributions';
import { money } from '../statutory/pay-view';
import { statutoryWages } from '../statutory/wages';
import { type MonthLine, sum } from './month-lines';

/** What a payslip says about PF and ESI. No database here. */

/** `wages`: what counts. `pf`, `esi`: null for somebody who is not in it. `law`: the first day of each value that was used. */
export type Statutory = { wages: Prisma.Decimal; pf: Pf | null; esi: Esi | null; law: Partial<Record<LawKey, string>> };

const ALWAYS: LawKey[] = ['WAGES_ALLOWANCES', 'DEDUCTIONS_LIMIT'];
const FOR_PF: LawKey[] = ['PF_CEILING', 'PF_RATE', 'PF_PENSION', 'PF_INSURANCE'];
const FOR_ESI: LawKey[] = ['ESI_RATE', 'ESI_NO_SHARE'];

/** `fullMonth`: the wages of a whole month. The wages are rounded once, and PF and ESI both start from them. */
export function statutoryOf(lines: readonly MonthLine[], fullMonth: Prisma.Decimal, covers: { pf: PfCover; esi: boolean }, law: readonly LawRow[], lastDay: Date): Statutory {
  const [full, allowance] = (['FULL', 'ALLOWANCE'] as const).map((group) => sum(lines.filter(({ wageGroup }) => wageGroup === group).map(({ amount }) => amount)));
  const wages = roundMoney(statutoryWages(full, allowance, lawOn(law, 'WAGES_ALLOWANCES', TAMIL_NADU, lastDay)!.percent));
  const pf = pfOf(wages, covers.pf, law, lastDay);
  const esi = covers.esi ? esiOf(wages, fullMonth, law, lastDay) : null;
  return { wages, pf, esi, law: lawSince(law, [...ALWAYS, ...(pf ? FOR_PF : []), ...(esi ? FOR_ESI : [])], TAMIL_NADU, lastDay) };
}

/** What the employee pays. Without an amount there is no line. */
export function statutoryLines({ wages, pf, esi }: Statutory, law: readonly LawRow[], lastDay: Date): MonthLine[] {
  const line = (kind: 'PF' | 'ESI', amount: Prisma.Decimal, detail: MonthLine['detail']): MonthLine[] =>
    (amount.isZero() ? [] : [{ kind, source: 'RULE', componentId: null, inputId: null, owedId: null, name: kind, type: 'DEDUCTION', wageGroup: null, amount, detail }]);
  const lines: MonthLine[] = [];
  if (pf) {
    // The insurance is always on the ceiling.
    const on = pf.wages.gt(pf.insuranceWages) ? 'FULL_PAY' : wholeRupees(wages).gt(pf.wages) ? 'CEILING' : 'WAGES';
    lines.push(...line('PF', pf.employee, { of: 'PF', percent: lawOn(law, 'PF_RATE', TAMIL_NADU, lastDay)!.employee, wages: money(pf.wages), on }));
  }
  if (esi) lines.push(...line('ESI', esi.employee, { of: 'ESI', percent: lawOn(law, 'ESI_RATE', TAMIL_NADU, lastDay)!.employee, wages: money(esi.wages) }));
  return lines;
}
