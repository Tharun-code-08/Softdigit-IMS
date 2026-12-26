import { ConflictException } from '@nestjs/common';
import { type HrLocalBodyKind, type HrOpeningTotals, type HrPtChoice, Prisma } from '@prisma/client';
import { lawOn, type LawRow, TAMIL_NADU } from '../../hr-settings/law-values';
import { inWords, refused } from '../../hr-setup/refusals';
import { type Employment, type RosterPerson, shopOn, workingPeriod } from '../../hr-setup/roster-day';
import { type FromDay, versionOn } from '../../hr-setup/shift-times';
import type { Named } from '../../hr-setup-list/setup-facts';
import { monthOf, type PayMonth } from '../month-pay';
import { monthsInWords } from '../opening/totals-span';
import { halfYearEnd, halfYearStart, monthInWords, monthsLater } from '../pay-months';
import { rupees } from './covers';
import { cutMonth, taxYearStart } from './half-years';

/** Professional tax of a person: what a half-year costs, what was taken, and what a month takes. No database here. */

/** `rates`: the amounts that HR has confirmed, in whole rupees, one for each band of income. */
export type TaxPlace = Named & { kind: HrLocalBodyKind; rates: (FromDay & { amounts: number[] })[] };
/** `state`: null when nobody has said it, and then the shop counts as one in Tamil Nadu. */
export type TaxShop = Named & { state: string | null; place: TaxPlace | null };
/** The finished payslips of a month, added up. `ptIncome`, `taxablePay`: the earnings with that mark. `taxBefore`: for the half-year before. */
export type FinishedTax = { month: Date; ptIncome: Prisma.Decimal; taxablePay: Prisma.Decimal; tax: Prisma.Decimal; taxBefore: Prisma.Decimal };
export type TaxChoice = Pick<HrPtChoice, 'halfYear' | 'amount' | 'proposed' | 'notBefore'>;
export type TaxPerson = Named & Employment & Pick<RosterPerson, 'homeShops'> & {
  /** Free from professional tax. */
  isFree: boolean;
  /** The first of the month from which on the payroll does not pay this person. */
  notPaidFrom: Date | null;
  choices: TaxChoice[];
  totals: Pick<HrOpeningTotals, 'firstMonth' | 'pay' | 'payWithoutBonus' | 'lastYearPay' | 'ptFirstHalf' | 'ptSecondHalf'> | null;
  finishedTax: FinishedTax[];
};
/** `firstMonth`: of the new payroll. `defaultShopId`: for people without a shop. */
export type TaxCompany = { law: readonly LawRow[]; firstMonth: Date; defaultShopId: string | null; shops: ReadonlyMap<string, TaxShop> };

/** What HR has to do first. NOT_SAID: the amount is known, but not what was taken before the first month. */
export type OpenTax = 'PLACE' | 'JOINED_LATER' | 'NO_INCOME' | 'CONFIRM' | 'NOT_SAID';
export type HalfYearTax = {
  halfYear: Date;
  place: TaxPlace | null;
  /** Of half of the tax year before, in whole rupees; null: not known. */
  income: number | null;
  amount: number | null;
  /** What the server proposes, and HR has to confirm. */
  proposal: number | null;
  /** Whether HR has picked the amount. */
  chosen: boolean;
  taken: Prisma.Decimal | null;
  open: OpenTax | null;
  /** In a sentence. */
  why: string;
};

const HALF_YEAR = 6;
const ZERO = new Prisma.Decimal(0);
const isSame = (a: Date, b: Date) => a.getTime() === b.getTime();
const addUp = (amounts: Prisma.Decimal[]) => amounts.reduce((sum, amount) => sum.plus(amount), ZERO);

/** "October 2026 to March 2027" */
export const halfYearInWords = (halfYear: Date): string => monthsInWords(halfYear, monthsLater(halfYear, HALF_YEAR - 1));

/** The amount of the first band that the income does not pass. The last amount is for everything above the last limit. */
export function bandAmount(income: number, upTo: readonly number[], amounts: readonly number[]): number {
  const band = upTo.findIndex((limit) => income <= limit);
  return amounts[band < 0 ? amounts.length - 1 : band];
}

/** Whether somebody works here in a month and the payroll pays them. */
export const isPaidIn = (person: Pick<TaxPerson, 'notPaidFrom'> & Employment, { start, end }: PayMonth): boolean => (!person.notPaidFrom || person.notPaidFrom > end) && !!workingPeriod(person, start, end);
/** Only whoever worked here before the first month can have opening totals. */
const wasHereBefore = ({ joiningDate }: TaxPerson, firstMonth: Date): boolean => !joiningDate || joiningDate < firstMonth;
/** The opening totals, when they are for this first month. */
export const totalsOf = ({ totals }: TaxPerson, firstMonth: Date): TaxPerson['totals'] => (totals && isSame(totals.firstMonth, firstMonth) ? totals : null);

/** What somebody was paid in the tax year before that of a half-year, or the month whose payslip is not finished. Null: nobody has entered it. */
function lastYearPay(person: TaxPerson, { firstMonth }: TaxCompany, halfYear: Date): { pay: Prisma.Decimal } | { unfinished: Date } | null {
  const thisYear = taxYearStart(halfYear);
  const lastYear = monthsLater(thisYear, -12);
  if (person.joiningDate && person.joiningDate >= thisYear) return null;
  const totals = totalsOf(person, firstMonth);
  if (firstMonth >= thisYear) {
    // They speak of the tax year before that of the first month, and of no other.
    const pay = isSame(taxYearStart(firstMonth), thisYear) ? totals?.lastYearPay : null;
    return pay ? { pay } : null;
  }
  let pay = ZERO;
  if (firstMonth > lastYear && wasHereBefore(person, firstMonth)) {
    if (!totals) return null;
    pay = totals.payWithoutBonus;
  }
  for (let month = firstMonth > lastYear ? firstMonth : lastYear; month < thisYear; month = monthsLater(month, 1)) {
    if (!isPaidIn(person, monthOf(month))) continue;
    const finished = person.finishedTax.find((one) => isSame(one.month, month));
    if (!finished) return { unfinished: month };
    pay = pay.plus(finished.ptIncome);
  }
  return { pay };
}
const halfOf = (known: ReturnType<typeof lastYearPay>): number | null => (known && 'pay' in known ? known.pay.div(2).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber() : null);

/** The income of half a year that decides the amount: half of what the person was paid in the tax year before. Null: not known. */
export const lastYearIncome = (person: TaxPerson, company: TaxCompany, halfYear: Date): number | null => halfOf(lastYearPay(person, company, halfYear));

/** The tax of a half-year is owed where somebody works on its first day, or on their first day in it. Moving afterwards changes nothing. */
const shopOf = (person: TaxPerson, { defaultShopId, shops }: TaxCompany, first: Date): TaxShop | null => shops.get(shopOn(person, first) ?? defaultShopId ?? '') ?? null;
const ruleOf = ({ law }: TaxCompany, kind: HrLocalBodyKind, halfYear: Date) => lawOn(law, `PT_${kind}`, TAMIL_NADU, halfYear)!;

/** The month whose pay the tax of a half-year is taken from. Without a place as in a town. */
export function cutOf(person: TaxPerson, company: TaxCompany, halfYear: Date): Date {
  const works = workingPeriod(person, halfYear, halfYearEnd(halfYear));
  const kind = shopOf(person, company, works?.first ?? halfYear)?.place?.kind ?? 'TOWN';
  return cutMonth(halfYear, ruleOf(company, kind, halfYear).cutMonths);
}

/** What was taken for a half-year, before the first month and since. Null: nobody has said. */
export function takenFor(person: TaxPerson, company: TaxCompany, halfYear: Date): Prisma.Decimal | null {
  const { firstMonth } = company;
  const isIn = (month: Date, start: Date) => month >= start && month < monthsLater(start, HALF_YEAR);
  const onPayslips = addUp(person.finishedTax.flatMap(({ month, tax, taxBefore }) => (isIn(month, halfYear) ? tax : isIn(month, monthsLater(halfYear, HALF_YEAR)) ? taxBefore : [])));
  if (halfYear >= firstMonth || !wasHereBefore(person, firstMonth)) return onPayslips;
  const start = taxYearStart(halfYear);
  const totals = isSame(taxYearStart(firstMonth), start) ? totalsOf(person, firstMonth) : null;
  const before = totals && (isSame(halfYear, start) ? totals.ptFirstHalf : totals.ptSecondHalf);
  if (before) return onPayslips.plus(before);
  // From the first month on the payroll takes the tax itself, so when the month of the cut is one of its own nothing was taken before.
  return cutOf(person, company, halfYear) < firstMonth ? null : onPayslips;
}

/** Chennai and the villages describe the income in ways of their own, so there the amount is only proposed. */
const isOnlyProposed = ({ kind }: TaxPlace) => kind !== 'TOWN';

/** Why there are no amounts for a shop, or null. */
function wrongPlace(shop: TaxShop | null, halfYear: Date): string | null {
  if (!shop) return 'Nobody has chosen the shop of people without one yet.';
  if (shop.state && shop.state !== TAMIL_NADU) return `${shop.name} is outside Tamil Nadu, and only its rules are known here.`;
  if (!shop.place) return `${shop.name} has no town or village yet.`;
  return versionOn(shop.place.rates, halfYear) ? null : `Nobody has confirmed the amounts of ${shop.place.name} for the half-year from ${inWords(halfYear)}.`;
}

/** What a half-year costs a person. Null for somebody who is free, or does not work here in it. */
export function halfYearTax(person: TaxPerson, company: TaxCompany, halfYear: Date): HalfYearTax | null {
  const works = person.isFree ? null : workingPeriod(person, halfYear, halfYearEnd(halfYear));
  if (!works) return null;
  const shop = shopOf(person, company, works.first);
  const place = shop?.place ?? null;
  const taken = takenFor(person, company, halfYear);
  const wrong = wrongPlace(shop, halfYear);
  if (wrong !== null || !place) return { halfYear, place, income: null, amount: null, proposal: null, chosen: false, taken, open: 'PLACE', why: wrong ?? '' };

  const known = lastYearPay(person, company, halfYear);
  const income = halfOf(known);
  const joined = person.joiningDate && person.joiningDate > halfYear ? person.joiningDate : null;
  const byRule = income === null || joined ? null : bandAmount(income, ruleOf(company, place.kind, halfYear).upTo, versionOn(place.rates, halfYear)!.amounts);
  const proposal = isOnlyProposed(place) ? byRule : null;
  // A choice that was made for another proposal does not count any more.
  const choice = person.choices.find((one) => isSame(one.halfYear, halfYear) && (one.proposed === null || one.proposed === proposal));
  const picked = choice?.amount ?? null;
  const amount = picked ?? (isOnlyProposed(place) ? null : byRule);
  const isUnsaid = !!amount && taken === null;
  const undecided = joined ? 'JOINED_LATER' : byRule === null ? 'NO_INCOME' : 'CONFIRM';

  const lastYear = monthsLater(taxYearStart(halfYear), -12);
  const lastYearInWords = monthsInWords(lastYear, monthsLater(lastYear, 11));
  const why = (): string => {
    if (isUnsaid) return `Nobody has said what was taken for ${halfYearInWords(halfYear)} before ${monthInWords(company.firstMonth)}.`;
    if (picked !== null && choice!.proposed === null) return `HR chose ${rupees(picked)}.${byRule !== null && byRule !== picked ? ` By last year's pay it is ${rupees(byRule)} now.` : ''}`;
    if (joined) return `Joined on ${inWords(joined)}. The tax is owed where somebody works on ${inWords(halfYear)}: say what this person pays here.`;
    if (byRule === null) return known && 'unfinished' in known ? `The pay of ${monthInWords(known.unfinished)} is not finished yet.` : `The pay of ${lastYearInWords} is not known.`;
    const rule = `${rupees(income!)} in half of ${lastYearInWords}: ${rupees(byRule)}`;
    if (!isOnlyProposed(place)) return `${rule} in ${place.name}.`;
    if (picked === null) return `${rule} by the rule of the towns. ${place.name} describes the income in another way, so somebody has to look at it.`;
    return `${rule} by the rule of the towns.${picked === byRule ? '' : ` HR chose ${rupees(picked)}.`}`;
  };
  return { halfYear, place, income, amount, proposal, chosen: picked !== null, taken, open: amount === null ? undecided : isUnsaid ? 'NOT_SAID' : null, why: why() };
}

export type TaxTake = { tax: HalfYearTax; amount: Prisma.Decimal };
/** `notTaken`: what is above the most for a tax year. `moved`: what HR has moved past the last pay. */
export type MonthTax = { takes: TaxTake[]; notTaken: Prisma.Decimal; moved: (TaxTake & { to: Date })[] };

/**
 * What a month takes, the oldest half-year first, or the first one that somebody has to decide about. Only half-years that are due:
 * from the month of the cut on, or with the last pay. For a month in which the person works here and has pay.
 */
export function taxOfMonth(someone: TaxPerson, company: TaxCompany, month: PayMonth): { open: HalfYearTax } | MonthTax {
  // A finished payslip of this month itself has not taken anything from what this month takes.
  const person = { ...someone, finishedTax: someone.finishedTax.filter((one) => !isSame(one.month, month.start)) };
  const current = halfYearStart(month.start);
  const before = monthsLater(current, -HALF_YEAR);
  const isLast = !!person.exitDate && person.exitDate <= month.end;
  const cut = cutOf(person, company, current);
  const due = [
    // Whoever had no pay from its month of the cut on. Never one that was to be taken before the first month.
    ...(cutOf(person, company, before) >= company.firstMonth && takenFor(person, company, before)?.isZero() ? [before] : []),
    ...(month.start >= cut || isLast ? [current] : []),
  ];

  const result: MonthTax = { takes: [], notTaken: ZERO, moved: [] };
  for (const halfYear of due) {
    const tax = halfYearTax(person, company, halfYear);
    if (!tax) continue;
    const to = person.choices.find((one) => isSame(one.halfYear, halfYear))?.notBefore;
    if (to && to > month.start) {
      if (isLast && !tax.open && amountDue(tax).gt(0)) result.moved.push({ tax, amount: amountDue(tax), to });
      continue;
    }
    if (tax.open) return { open: tax };
    const asked = amountDue(tax);
    const amount = Prisma.Decimal.min(asked, roomOf(person, company, halfYear, result.takes));
    if (amount.gt(0)) result.takes.push({ tax, amount });
    // Said once, and not again in every month after it.
    if (amount.gt(0) || isSame(month.start, cut)) result.notTaken = result.notTaken.plus(asked.minus(amount));
  }
  return result;
}

const amountDue = ({ amount, taken }: HalfYearTax): Prisma.Decimal => Prisma.Decimal.max(0, new Prisma.Decimal(amount ?? 0).minus(taken ?? 0));

/** How much the law still allows for the tax year of a half-year. What nobody has said counts as 0. */
function roomOf(person: TaxPerson, company: TaxCompany, halfYear: Date, takes: readonly TaxTake[]): Prisma.Decimal {
  const start = taxYearStart(halfYear);
  const { yearly } = lawOn(company.law, 'PT_LIMIT', TAMIL_NADU, start)!;
  const taken = [start, monthsLater(start, HALF_YEAR)].map((half) => takenFor(person, company, half) ?? ZERO);
  const now = takes.filter(({ tax }) => isSame(taxYearStart(tax.halfYear), start)).map(({ amount }) => amount);
  return Prisma.Decimal.max(0, new Prisma.Decimal(yearly).minus(addUp([...taken, ...now])));
}

/** The first half-year that a month of the span has to wait for. `from`, `to`: the first days of months. */
export function openTax(person: TaxPerson, company: TaxCompany, from: Date, to: Date): HalfYearTax | null {
  for (let start = from; start <= to; start = monthsLater(start, 1)) {
    const month = monthOf(start);
    if (!isPaidIn(person, month)) continue;
    const tax = taxOfMonth(person, company, month);
    if ('open' in tax) return tax.open;
  }
  return null;
}

/** The months to which the tax of a half-year can be moved: after the one of its cut and before the next one. */
export function laterMonths(person: TaxPerson, company: TaxCompany, halfYear: Date): Date[] {
  const next = cutOf(person, company, monthsLater(halfYear, HALF_YEAR));
  const months: Date[] = [];
  for (let month = monthsLater(cutOf(person, company, halfYear), 1); month < next; month = monthsLater(month, 1)) months.push(month);
  return months;
}

/** `notBefore`: the first of a month. */
export type SentTax = { amount: number | null; notBefore: Date | null; reason: string | null };

/** What HR sent for a half-year as it is stored, or a refusal. Null: the choice goes, and the rule counts again. */
export function checkedTaxChoice(person: TaxPerson, company: TaxCompany, halfYear: Date, { amount, notBefore, reason }: SentTax): Omit<TaxChoice, 'halfYear'> | null {
  if (person.isFree) throw new ConflictException({ message: `${person.name} is free from professional tax.`, code: 'TAX_FREE' });
  // As if nobody had decided anything: that is what the server says now.
  const tax = halfYearTax({ ...person, choices: [] }, company, halfYear);
  if (!tax) throw refused('halfYear', 'Choose a half-year from the list.');
  if (tax.open === 'PLACE') throw new ConflictException({ message: tax.why, code: 'PLACE_NOT_CONFIRMED' });
  const place = tax.place!;
  const before = person.choices.find((one) => isSame(one.halfYear, halfYear));

  if (amount === null && notBefore === null && before) return null;
  if (amount === null && tax.amount === null) throw refused('amount', 'Choose an amount.');
  if (amount === null && notBefore === null) return null;
  if (amount !== null) {
    if (tax.amount !== null && (before?.amount ?? null) === null) throw refused('amount', `Last year's pay gives the amount: ${rupees(tax.amount)}. It can only be taken later.`);
    if (amount !== 0 && !versionOn(place.rates, halfYear)!.amounts.includes(amount)) throw refused('amount', `Choose one of the amounts of ${place.name}.`);
  }
  if (notBefore) {
    const months = laterMonths(person, company, halfYear);
    if (!months.some((month) => isSame(month, notBefore))) throw refused('notBefore', `Choose a month from ${monthsInWords(months[0], months.at(-1)!)}.`);
  }
  const isProposal = amount !== null && amount === tax.proposal && notBefore === null;
  if (!isProposal && !reason) throw refused('reason', 'Write why.');
  return { amount, proposed: amount === null ? null : tax.proposal, notBefore };
}
