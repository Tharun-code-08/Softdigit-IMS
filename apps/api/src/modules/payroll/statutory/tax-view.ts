import { versionOn } from '../../hr-setup/shift-times';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { monthOf } from '../month-pay';
import { formatDay } from '../pay-lines';
import { halfYearStart, monthsLater, monthText } from '../pay-months';
import { later } from './covers';
import { money } from './pay-view';
import { cutOf, type HalfYearTax, halfYearTax, isPaidIn, laterMonths, openTax, type OpenTax, type TaxCompany, type TaxPerson } from './professional-tax';
import type { PersonTaxFacts } from './tax-facts';

/** What the pages show about professional tax. No database here. */
export type ViewedPerson = Omit<TaxPerson, 'choices'> & Pick<PersonTaxFacts, 'choices'>;

/** The months that can wait for a decision: a tax that is due stays due, so the last month and those to come say it all. */
const openFrom = (from: Date, today: Date): Date => later(from, monthsLater(today, -1));

/** The first half-year that somebody has to decide about, up to the last month of the span. */
export const openTaxIn = (person: ViewedPerson, company: TaxCompany, { from, to }: { from: Date; to: Date }, today: Date): HalfYearTax | null => openTax(person, company, openFrom(from, today), to);

/** The half-years that can be decided, the newest first: that of the last month of the span, that of now, and the one before while something of it can still be taken. */
export function decidableHalfYears(person: ViewedPerson, company: TaxCompany, { from, to }: { from: Date; to: Date }, today: Date): HalfYearTax[] {
  const now = halfYearStart(later(from, today));
  const before = monthsLater(now, -6);
  const canStillBeTaken = (tax: HalfYearTax) => cutOf(person, company, before) >= company.firstMonth && !!tax.taken?.isZero() && tax.amount !== 0;
  const days = [...new Set([halfYearStart(to), now].map((day) => day.getTime()))].map((time) => new Date(time));
  const taxes = days.flatMap((day) => halfYearTax(person, company, day) ?? []);
  const last = halfYearTax(person, company, before);
  return last && canStillBeTaken(last) ? [...taxes, last] : taxes;
}

/** The last month in which somebody gets pay here, when it is before a day. */
function lastPayBefore(person: ViewedPerson, day: Date): Date | null {
  const last = person.exitDate && person.exitDate < day ? monthOf(person.exitDate) : null;
  return last && isPaidIn(person, last) ? last.start : null;
}

export type ShownHalfYear = {
  halfYear: string; takenWith: string; place: string | null; income: number | null; amount: number | null; proposal: number | null; chosen: boolean; open: OpenTax | null; why: string; taken: string | null;
  laterMonths: string[]; notBefore: string | null; reason: string | null; by: string | null; at: string | null; amounts: { upTo: number | null; amount: number }[];
};
export function shownHalfYear(person: ViewedPerson, company: TaxCompany, tax: HalfYearTax, nameOf: (id: string) => string): ShownHalfYear {
  const { halfYear, place, income, amount, proposal, chosen, open, why, taken } = tax;
  const choice = person.choices.find((one) => one.halfYear.getTime() === halfYear.getTime());
  const cut = cutOf(person, company, halfYear);
  const upTo = place ? lawOn(company.law, `PT_${place.kind}`, TAMIL_NADU, halfYear)!.upTo : [];
  return {
    halfYear: formatDay(halfYear), takenWith: monthText(lastPayBefore(person, cut) ?? cut), place: place?.name ?? null, income, amount, proposal, chosen, open, why, taken: taken && money(taken),
    laterMonths: laterMonths(person, company, halfYear).map(monthText),
    notBefore: choice?.notBefore ? monthText(choice.notBefore) : null, reason: choice?.reason ?? null, by: choice ? nameOf(choice.enteredById) : null, at: choice?.enteredAt.toISOString() ?? null,
    amounts: (place && versionOn(place.rates, halfYear)?.amounts.map((one, band) => ({ upTo: upTo[band] ?? null, amount: one }))) ?? [],
  };
}
