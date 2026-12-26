import { type HrLocalBodyKind, Prisma } from '@prisma/client';
import { lawOn, type LawRow, TAMIL_NADU } from '../../hr-settings/law-values';
import type { Named } from '../../hr-setup-list/setup-facts';
import type { LineDetail } from '../month/month-lines';
import type { PayMonth } from '../month-pay';
import { parseDay } from '../pay-lines';
import { type HalfYearTax, restOf } from '../statutory/professional-tax';
import { incomeTaxDue, professionalTaxDue, welfareFundDue } from './due-days';

/** What a company owes of professional tax, to the welfare fund and of income tax on pay, from its payslips. No database here. */

const ZERO = new Prisma.Decimal(0);
const sum = (amounts: Prisma.Decimal[]) => amounts.reduce((all, amount) => all.plus(amount), ZERO);
/** `isOwners`: only the Owner sees it, because of the run or of the person. */
type Whose = { employeeId: string; isOwners: boolean };
/** `placeId`: only of professional tax, where each line is paid to its own office and has its own last day. */
export type TaxLine = { name: string; amount: Prisma.Decimal; placeId?: string; dueOn?: Date | null };

/** `income`: of half of the tax year before, null when nobody knows it. `isTaken`: from the pay. If not, the company owes it all the same. */
export type PtPart = Whose & { halfYear: Date; place: Named; income: number | null; tax: Prisma.Decimal; isTaken: boolean };

/** What a line of a payslip took. It can be for the half-year before that of its month. */
export const ptPart = (amount: Prisma.Decimal, detail: Extract<LineDetail, { of: 'PROFESSIONAL_TAX' }>, whose: Whose): PtPart =>
  ({ ...whose, halfYear: parseDay(detail.halfYear), place: detail.place, income: detail.income, tax: amount, isTaken: true });

/**
 * What no pay took, although the person was paid when it was due: somebody has moved it. Null: nothing, or somebody still has to decide
 * about the amount. `room`: what the most for a tax year leaves.
 */
export function untakenPart(tax: Pick<HalfYearTax, 'halfYear' | 'place' | 'income' | 'amount' | 'taken' | 'open' | 'settled'>, room: Prisma.Decimal, whose: Whose): PtPart | null {
  const { halfYear, place, income, open, settled } = tax;
  if (open || !place) return null;
  const rest = Prisma.Decimal.min(restOf(tax as HalfYearTax), room);
  // The numbers behind a settled half-year are for the Owner alone.
  return rest.gt(0) ? { employeeId: whose.employeeId, isOwners: whose.isOwners || settled, halfYear, place: { id: place.id, name: place.name }, income, tax: rest, isTaken: false } : null;
}

export type KindOfPlace = (placeId: string) => HrLocalBodyKind | null;
/** A line for each place, by name, and one more for what no pay took there. `kindOf`: null for a place that is not there any more. */
export function ptLines(parts: readonly PtPart[], halfYear: Date, law: readonly LawRow[], kindOf: KindOfPlace): TaxLine[] {
  const places = new Map(parts.map(({ place }) => [place.id, place]));
  return [...places.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
    .flatMap(({ id: placeId, name }) => {
      const amountOf = (isTaken: boolean) => sum(parts.filter((part) => part.place.id === placeId && part.isTaken === isTaken).map(({ tax }) => tax));
      const dueOn = placeDueOn(kindOf(placeId), halfYear, law);
      return [{ name, amount: amountOf(true) }, { name: `${name}, not taken from the pay`, amount: amountOf(false) }].filter(({ amount }) => amount.gt(0)).map((line) => ({ ...line, placeId, dueOn }));
    });
}

function placeDueOn(kind: HrLocalBodyKind | null, halfYear: Date, law: readonly LawRow[]): Date | null {
  const rule = kind && lawOn(law, `PT_${kind}`, TAMIL_NADU, halfYear);
  return rule ? professionalTaxDue(halfYear, rule) : null;
}
/** With several places the first of their days. */
export const firstDay = (lines: readonly Pick<TaxLine, 'dueOn'>[]): Date | null =>
  lines.reduce<Date | null>((first, { dueOn }) => (dueOn && (!first || dueOn < first) ? dueOn : first), null);

export type FundPart = Whose & { employee: Prisma.Decimal; employer: Prisma.Decimal };
export const fundLines = (parts: readonly FundPart[]): TaxLine[] =>
  [{ name: "Employees' share", amount: sum(parts.map(({ employee }) => employee)) }, { name: 'Share of the company', amount: sum(parts.map(({ employer }) => employer)) }];
/** `month`: whose pay it is taken from. */
export function fundDueOn({ start, end }: PayMonth, law: readonly LawRow[]): Date | null {
  const dates = lawOn(law, 'LWF_DATES', TAMIL_NADU, end);
  return dates && welfareFundDue(start.getUTCFullYear(), dates);
}

/** `month`: whose pay it is, not when it was paid. */
export type IncomeTaxPart = Whose & { payslipId: string; month: Date; tax: Prisma.Decimal };
export const incomeTaxLines = (parts: readonly IncomeTaxPart[]): TaxLine[] => [{ name: 'Income tax', amount: sum(parts.map(({ tax }) => tax)) }];
export function incomeTaxDueOn(paidIn: PayMonth, law: readonly LawRow[]): Date | null {
  const rule = lawOn(law, 'INCOME_TAX_DUE', TAMIL_NADU, paidIn.end);
  return rule && incomeTaxDue(paidIn, rule);
}
