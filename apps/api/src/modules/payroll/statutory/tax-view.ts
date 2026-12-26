import type { Prisma } from '@prisma/client';
import { versionOn } from '../../hr-setup/shift-times';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { formatDay } from '../pay-lines';
import { halfYearStart, monthsLater, monthText } from '../pay-months';
import { later } from './covers';
import { money } from './pay-view';
import {
  aheadFor, amountDue, dueWith, type HalfYearTax, halfYearTax, isCutByOwner, isEverLookedAt, isSettled, isStillLookedAt, laterMonths, moveThatStays, openRest, openTax, type OpenTax, takenNext, type TaxCompany, type TaxPerson,
} from './professional-tax';
import type { PersonTaxFacts } from './tax-facts';

/** What the pages show about professional tax. No database here. */
export type ViewedPerson = Omit<TaxPerson, 'choices'> & Pick<PersonTaxFacts, 'choices'>;

/** The months that can wait for a decision: a tax that is due stays due, so the last month and those to come say it all. */
const openFrom = (from: Date, today: Date): Date => later(from, monthsLater(today, -1));

/** The first half-year that somebody has to decide about, up to the last month of the span. */
export const openTaxIn = (person: ViewedPerson, company: TaxCompany, { from, to }: { from: Date; to: Date }, today: Date): HalfYearTax | null => openTax(person, company, openFrom(from, today), to);

/**
 * The half-years that can be decided, the newest first: those of the last month of the span, of now and of the first month that can
 * wait, and the ones before while a payslip that is not finished looks at them. So whatever a run or `openTaxIn` asks for is one of them.
 * `isOwner`: only the Owner gets one that is settled, as long as a rest could still be taken.
 */
export function decidableHalfYears(person: ViewedPerson, company: TaxCompany, { from, to }: { from: Date; to: Date }, today: Date, isOwner = false): HalfYearTax[] {
  const now = halfYearStart(later(from, today));
  const isOver = (tax: HalfYearTax) => !tax.open && !tax.chosen && (tax.settled ? tax.asOfNow !== null && openRest(tax).isZero() : amountDue(tax).isZero());
  const canTakeRest = (day: Date) => isOwner && isSettled(person, day) && aheadFor(person, company, day, today).length > 0;
  const days = [...new Set([halfYearStart(to), now, halfYearStart(openFrom(from, today))].map((day) => day.getTime()))].map((time) => new Date(time));
  const before = [-6, -12].map((months) => monthsLater(now, months)).filter((day) => days.every((one) => day < one) && (canTakeRest(day) || isStillLookedAt(person, company, day, to)));
  const taxOf = (day: Date) => halfYearTax(person, company, day) ?? [];
  return [...days.filter((day) => isEverLookedAt(person, company, day)).flatMap(taxOf), ...before.flatMap(taxOf).filter((tax) => !isOver(tax))].filter(({ settled }) => isOwner || !settled);
}

/** What the address of the run that holds a month of the person ends with. Null: there is no such run for whoever asks. */
export type RunOfMonth = (month: Date) => string | null;
/** The page where something else than a choice is missing first, or null. */
export function taxLink({ open, missing }: HalfYearTax, { firstMonth }: TaxCompany, runOf: RunOfMonth): string | null {
  if (open === 'PLACE') return '/hr/payroll/setup';
  if (open === 'NOT_SAID' || (open === 'NO_INCOME' && missing === 'TOTALS')) return `/hr/payroll/opening?month=${monthText(firstMonth)}`;
  const run = open === 'NO_INCOME' && missing instanceof Date ? runOf(missing) : null;
  return run && `/hr/payroll/runs/${run}`;
}

/** The later month that HR has chosen, while the tax can still wait for it. A yes to another amount keeps it, with its reason. */
export function keptMove(person: ViewedPerson, company: TaxCompany, halfYear: Date, today: Date): { notBefore: Date; reason: string | null } | null {
  const choice = person.choices.find((one) => one.halfYear.getTime() === halfYear.getTime());
  if (!choice?.notBefore) return null;
  const { notBefore, reason } = choice;
  if (laterMonths(person, company, halfYear, today).some((month) => month.getTime() === notBefore.getTime())) return { notBefore, reason };
  const stays = moveThatStays(person, company, halfYear, today);
  return stays && { notBefore: stays, reason };
}

export type ShownHalfYear = {
  halfYear: string; dueWith: string | null; takenWith: string | null; place: string | null; income: number | null; amount: number | null; proposal: number | null; chosen: boolean; open: OpenTax | null; why: string; link: string | null; taken: string | null;
  laterMonths: string[]; notBefore: string | null; canTakeBack: boolean; outdated: number | null; reason: string | null; by: string | null; at: string | null; amounts: { upTo: number | null; amount: number }[];
  /** Only for the Owner, who alone decides about it: as in isSettled. */
  settled?: true;
  /** Only for the Owner: what the own runs took. Left out when that is nothing and it is not settled. */
  ownTook?: string;
};
/** Who reads, and what only they can say. `ownTook`: asked only for the Owner. */
export type TaxReader = { isOwner: boolean; nameOf: (id: string) => string; runOf: RunOfMonth; ownTook: (halfYear: Date) => Prisma.Decimal };
export function shownHalfYear(person: ViewedPerson, company: TaxCompany, tax: HalfYearTax, today: Date, { isOwner, nameOf, runOf, ownTook }: TaxReader): ShownHalfYear {
  const byOwnRuns = isOwner ? ownTook(tax.halfYear) : null;
  const { halfYear, place, income, amount, proposal, chosen, settled, open, why } = tax;
  // What is kept back would tell others what a run of the Owner's took.
  const taken = isOwner || !isCutByOwner(person, company, tax) ? tax.taken : null;
  const choice = person.choices.find((one) => one.halfYear.getTime() === halfYear.getTime());
  const [due, next] = [dueWith(person, company, halfYear, today), takenNext(person, company, halfYear, today)];
  const stays = moveThatStays(person, company, halfYear, today);
  const upTo = place ? lawOn(company.law, `PT_${place.kind}`, TAMIL_NADU, halfYear)!.upTo : [];
  return {
    halfYear: formatDay(halfYear), dueWith: due && monthText(due), takenWith: next && monthText(next), place: place?.name ?? null, income, amount, proposal, chosen, open, why, link: taxLink(tax, company, runOf), taken: taken && money(taken),
    laterMonths: laterMonths(person, company, halfYear, today).map(monthText),
    notBefore: choice?.notBefore ? monthText(choice.notBefore) : null, canTakeBack: !!choice && !(stays && stays.getTime() === choice.notBefore?.getTime()),
    outdated: choice && choice.amount !== amount ? choice.amount : null, reason: choice?.reason ?? null, by: choice ? nameOf(choice.enteredById) : null, at: choice?.enteredAt.toISOString() ?? null,
    amounts: (place && versionOn(place.rates, halfYear)?.amounts.map((one, band) => ({ upTo: upTo[band] ?? null, amount: one }))) ?? [],
    ...(settled && { settled }), ...(byOwnRuns && (settled || byOwnRuns.gt(0)) && { ownTook: money(byOwnRuns) }),
  };
}
