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
import { later, rupees } from './covers';
import { cutMonth, taxYearStart } from './half-years';

/** Professional tax of a person: what a half-year costs, what was taken, and what a month takes. No database here. */

/** `rates`: the amounts that HR has confirmed, in whole rupees, one for each band of income. */
export type TaxPlace = Named & { kind: HrLocalBodyKind; rates: (FromDay & { amounts: number[] })[] };
/** `state`: null when nobody has said it, and then the shop counts as one in Tamil Nadu. */
export type TaxShop = Named & { state: string | null; place: TaxPlace | null };
/**
 * The finished payslips of a month, added up. `ptIncome`, `taxablePay`: the earnings with that mark. `taxBefore`: for the half-year
 * before. `ofOwner`: a run of the Owner's has the payslip, and HR pays the person now. What it took is taken, and its pay counts only
 * for a half-year that is settled. `isDraft`: only of the Owner's, and then the month can have a finished payslip beside it.
 * `isLastWay`: with a draft, as in run/whose-month.ts. Otherwise the month belongs to the run of HR, whatever that draft still holds.
 */
export type FinishedTax = { month: Date; ptIncome: Prisma.Decimal; taxablePay: Prisma.Decimal; tax: Prisma.Decimal; taxBefore: Prisma.Decimal; ofOwner?: boolean; isDraft?: boolean; isLastWay?: boolean };
/** `byOwner`: the Owner made it while the pay was hidden, or for a half-year that was settled. */
export type TaxChoice = Pick<HrPtChoice, 'halfYear' | 'amount' | 'proposed' | 'notBefore'> & { byOwner?: boolean };
export type TaxPerson = Named & Employment & Pick<RosterPerson, 'homeShops'> & {
  /** Free from professional tax. */
  isFree: boolean;
  /** The Owner pays the person now, so nothing is settled for anybody. */
  withOwner?: boolean;
  /** The month that is asked about was not paid in time, and the run of a later one pays it now. */
  isLate?: boolean;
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
  /** The amount, or what is proposed now when nobody has picked one, or for another proposal. Of a settled half-year nobody is asked again, so this tells the Owner. */
  asOfNow: number | null;
  /** Whether somebody has picked the amount. Of a settled half-year only what the Owner picked. */
  chosen: boolean;
  taken: Prisma.Decimal | null;
  /** As in isSettled. Then the numbers here are for the Owner alone. */
  settled: boolean;
  /** Whether a run takes what is left by itself. */
  isDue: boolean;
  open: OpenTax | null;
  /** What would tell the income: the opening totals, or the payslip of this month, which can be in a run of the Owner's. Null: nothing, or nothing is missing. */
  missing: 'TOTALS' | Date | null;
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

/** What the payslips of a month took for a half-year. */
function taxFor({ month, tax, taxBefore }: FinishedTax, halfYear: Date): Prisma.Decimal {
  const isIn = (start: Date) => month >= start && month < monthsLater(start, HALF_YEAR);
  return isIn(halfYear) ? tax : isIn(monthsLater(halfYear, HALF_YEAR)) ? taxBefore : ZERO;
}
/** The payslips of the Owner's runs that took something of a half-year, once HR pays the person. */
const ownersFor = ({ finishedTax }: Pick<TaxPerson, 'finishedTax'>, halfYear: Date) => finishedTax.filter((one) => one.ofOwner && taxFor(one, halfYear).gt(0));
/** How much that is together. */
export const takenByOwner = (person: Pick<TaxPerson, 'finishedTax'>, halfYear: Date): Prisma.Decimal => addUp(ownersFor(person, halfYear).map((one) => taxFor(one, halfYear)));
const isTakenByOwner = (person: Pick<TaxPerson, 'finishedTax'>, halfYear: Date) => ownersFor(person, halfYear).length > 0;
const hasDraft = (person: Pick<TaxPerson, 'finishedTax'>, halfYear: Date) => ownersFor(person, halfYear).some(({ isDraft }) => isDraft);
/**
 * Whether a half-year is in the hands of the Owner although HR pays the person now: a run of the Owner's, in whatever state, took
 * something of it, or there is a choice of the Owner's. Then the run of HR neither asks for a decision nor takes a rest by itself, also
 * when the amount rises later: only a choice of the Owner's takes one.
 */
export const isSettled = (person: Pick<TaxPerson, 'finishedTax' | 'choices' | 'withOwner'>, halfYear: Date): boolean =>
  !person.withOwner && (isTakenByOwner(person, halfYear) || person.choices.some((one) => one.byOwner && isSame(one.halfYear, halfYear)));
/** Whether a month lies before the first one in which a run of the Owner's took something of a half-year. One that is paid late comes after it all the same: it never took anything itself. */
const isBeforeOwner = (person: TaxPerson, halfYear: Date, month: Date): boolean => {
  const theirs = ownersFor(person, halfYear);
  return !person.isLate && theirs.length > 0 && theirs.every((one) => month < one.month);
};
/** The payslip that says what a month brought: a finished one before a draft. */
export const payslipOf = ({ finishedTax }: Pick<TaxPerson, 'finishedTax'>, month: Date): FinishedTax | undefined => {
  const ofMonth = finishedTax.filter((one) => isSame(one.month, month));
  return ofMonth.find(({ isDraft }) => !isDraft) ?? ofMonth[0];
};

type LastYearPay = { pay: Prisma.Decimal } | { unfinished: Date } | { withOwner: Date } | { untold: true } | null;
/**
 * What somebody was paid in the tax year before that of a half-year, or the month whose payslip is not finished. `withOwner`: the month
 * that a run of the Owner's has, unless its pay may count (`withOwners`). `untold`: the opening totals can say it. Null: nothing here can.
 */
function lastYearPay(person: TaxPerson, { firstMonth }: TaxCompany, halfYear: Date, withOwners: boolean): LastYearPay {
  const thisYear = taxYearStart(halfYear);
  const lastYear = monthsLater(thisYear, -12);
  if (person.joiningDate && person.joiningDate >= thisYear) return null;
  const totals = totalsOf(person, firstMonth);
  if (firstMonth >= thisYear) {
    // They speak of the tax year before that of the first month, and of no other.
    if (!isSame(taxYearStart(firstMonth), thisYear)) return null;
    return totals?.lastYearPay ? { pay: totals.lastYearPay } : { untold: true };
  }
  let pay = ZERO;
  if (firstMonth > lastYear && wasHereBefore(person, firstMonth)) {
    if (!totals) return { untold: true };
    pay = totals.payWithoutBonus;
  }
  for (let month = firstMonth > lastYear ? firstMonth : lastYear; month < thisYear; month = monthsLater(month, 1)) {
    if (!isPaidIn(person, monthOf(month))) continue;
    const finished = payslipOf(person, month);
    if (!finished || (!withOwners && finished.isDraft && !finished.isLastWay)) return { unfinished: month };
    if (finished.ofOwner && !withOwners) return { withOwner: month };
    pay = pay.plus(finished.ptIncome);
  }
  return { pay };
}
const halfOf = (known: LastYearPay): number | null => (known && 'pay' in known ? known.pay.div(2).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber() : null);

/** The income of half a year that decides the amount: half of what the person was paid in the tax year before. Null: not known. */
export const lastYearIncome = (person: TaxPerson, company: TaxCompany, halfYear: Date): number | null => halfOf(lastYearPay(person, company, halfYear, isSettled(person, halfYear)));

/** The tax of a half-year is owed where somebody works on its first day, or on their first day in it. Moving afterwards changes nothing. */
const shopOf = (person: TaxPerson, { defaultShopId, shops }: TaxCompany, first: Date): TaxShop | null => shops.get(shopOn(person, first) ?? defaultShopId ?? '') ?? null;
const ruleOf = ({ law }: TaxCompany, kind: HrLocalBodyKind, halfYear: Date) => lawOn(law, `PT_${kind}`, TAMIL_NADU, halfYear)!;

/** The month whose pay the tax of a half-year is taken from. Without a place as in a town. */
export function cutOf(person: TaxPerson, company: TaxCompany, halfYear: Date): Date {
  const works = workingPeriod(person, halfYear, halfYearEnd(halfYear));
  const kind = shopOf(person, company, works?.first ?? halfYear)?.place?.kind ?? 'TOWN';
  return cutMonth(halfYear, ruleOf(company, kind, halfYear).cutMonths);
}

const takenOnPayslips = ({ finishedTax }: TaxPerson, halfYear: Date) => addUp(finishedTax.map((one) => taxFor(one, halfYear)));

/** What was taken for a half-year, before the first month and since. Null: nobody has said. */
export function takenFor(person: TaxPerson, company: TaxCompany, halfYear: Date): Prisma.Decimal | null {
  const { firstMonth } = company;
  const onPayslips = takenOnPayslips(person, halfYear);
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
  const settled = isSettled(person, halfYear);
  const said = takenFor(person, company, halfYear);
  const taken = said ?? (settled ? takenOnPayslips(person, halfYear) : null);
  const wrong = wrongPlace(shop, halfYear);
  if (wrong !== null || !place) return { halfYear, place: settled ? null : place, income: null, amount: null, proposal: null, asOfNow: null, chosen: false, taken, settled, isDue: false, open: settled ? null : 'PLACE', missing: null, why: wrong ?? '' };

  const known = lastYearPay(person, company, halfYear, settled);
  const income = halfOf(known);
  const joined = person.joiningDate && person.joiningDate > halfYear ? person.joiningDate : null;
  const byRule = income === null || joined ? null : bandAmount(income, ruleOf(company, place.kind, halfYear).upTo, versionOn(place.rates, halfYear)!.amounts);
  const proposal = isOnlyProposed(place) && !settled ? byRule : null;
  // A choice that was made for another proposal does not count any more. Of a settled half-year it stays, because nobody else is asked again.
  const choice = person.choices.find((one) => isSame(one.halfYear, halfYear) && (settled || one.proposed === null || one.proposed === proposal));
  const picked = choice?.amount ?? null;
  const amount = picked ?? (isOnlyProposed(place) ? null : byRule);
  const isOutdated = !!choice && choice.proposed !== null && byRule !== null && choice.proposed !== byRule;
  const asOfNow = isOutdated ? byRule : (picked ?? byRule);
  const isUnsaid = !!amount && said === null;
  const chosen = picked !== null && (!settled || !!choice?.byOwner);
  // The Owner can have moved the tax without an amount. Then the rule gives it, as long as no run of the Owner's took anything and the
  // rule needs no pay that only the Owner knows.
  const isMoved = () => { const told = lastYearPay(person, company, halfYear, false); return !isTakenByOwner(person, halfYear) && !!told && 'pay' in told; };
  // What a draft of the Owner's takes is not final, so nothing goes by it.
  const isDue = !settled || (!isUnsaid && !!choice?.byOwner && !hasDraft(person, halfYear) && (chosen || isMoved()));
  const undecided = joined ? 'JOINED_LATER' : byRule === null ? 'NO_INCOME' : 'CONFIRM';

  const missing = known && 'unfinished' in known ? known.unfinished : known && 'withOwner' in known ? known.withOwner : known && 'untold' in known ? 'TOTALS' as const : null;

  const lastYear = monthsLater(taxYearStart(halfYear), -12);
  const lastYearInWords = monthsInWords(lastYear, monthsLater(lastYear, 11));
  const why = (): string => {
    if (isUnsaid) return `Nobody has said what was taken for ${halfYearInWords(halfYear)} before ${monthInWords(company.firstMonth)}.`;
    if (picked !== null && (settled || choice!.proposed === null)) return `${settled && choice!.byOwner ? 'The Owner' : 'HR'} chose ${rupees(picked)}.${byRule !== null && byRule !== picked ? ` By last year's pay it is ${rupees(byRule)} now.` : ''}`;
    if (joined) return `Joined on ${inWords(joined)}. The tax is owed where somebody works on ${inWords(halfYear)}: say what this person pays here.`;
    if (known && 'withOwner' in known) return 'Worked out with months that the Owner has.';
    if (byRule === null) return missing instanceof Date ? `The pay of ${monthInWords(missing)} is not finished yet.` : `The pay of ${lastYearInWords} is not known.`;
    const rule = `${rupees(income!)} in half of ${lastYearInWords}: ${rupees(byRule)}`;
    if (!isOnlyProposed(place)) return `${rule} in ${place.name}.`;
    if (picked === null) return `${rule} by the rule of the towns. ${place.name} describes the income in another way, so somebody has to look at it.`;
    return `${rule} by the rule of the towns.${picked === byRule ? '' : ` HR chose ${rupees(picked)}.`}`;
  };
  return { halfYear, place, income, amount, proposal, asOfNow, chosen, taken, settled, isDue, open: settled ? null : amount === null ? undecided : isUnsaid ? 'NOT_SAID' : null, missing, why: why() };
}

/** `untold`: others would learn from the numbers behind the amount what a run of the Owner's took. */
export type TaxTake = { tax: HalfYearTax; amount: Prisma.Decimal; untold: boolean };
/** `notTaken`: what is above the most for a tax year, and that most. `moved`: what HR has moved past the last pay. */
export type MonthTax = { takes: TaxTake[]; notTaken: (Omit<TaxTake, 'untold'> & { yearly: number })[]; moved: (Omit<TaxTake, 'untold'> & { to: Date })[]; forOwner: ForOwner[] };
/**
 * What only the Owner is told about a settled half-year. DRAFT: the own run that took something is one again. CHOICE: no own run took
 * anything, and only the choice is left. EARLIER: this month takes `amount`, and an own run of a later month took a part. MOVED: this is
 * the last pay, and the Owner has moved `amount` past it. REST: what is proposed now is `amount` higher than what was taken, and the Owner has not decided about it.
 */
export type ForOwner = { tax: HalfYearTax } & ({ about: 'DRAFT' | 'CHOICE' } | { about: 'REST'; amount: Prisma.Decimal } | { about: 'EARLIER'; amount: Prisma.Decimal; byOwner: Prisma.Decimal } | { about: 'MOVED'; amount: Prisma.Decimal; to: Date });

const isLastPay = ({ exitDate }: TaxPerson, month: PayMonth): boolean => !!exitDate && exitDate <= month.end;
const choiceFor = ({ choices }: TaxPerson, halfYear: Date) => choices.find((one) => isSame(one.halfYear, halfYear));

/** Whether a settled half-year is not over: there is a rest, or no finished run of the Owner's took anything. */
function staysWithOwner(person: TaxPerson, company: TaxCompany, halfYear: Date): boolean {
  if (!isSettled(person, halfYear)) return false;
  if (!isTakenByOwner(person, halfYear) || hasDraft(person, halfYear)) return true;
  const tax = halfYearTax(person, company, halfYear);
  return !!tax && openRest(tax).gt(0);
}

/** The half-years that a month looks at, the oldest first: its own from the month of the cut on or with the last pay, and the one before while something of it can be open. */
function lookedAt(person: TaxPerson, company: TaxCompany, month: PayMonth, isLast = isLastPay(person, month)): Date[] {
  const current = halfYearStart(month.start);
  const before = monthsLater(current, -HALF_YEAR);
  const to = choiceFor(person, before)?.notBefore;
  // What a run of the Owner's took in a later month was not taken yet.
  const then = isBeforeOwner(person, before, month.start) ? { ...person, finishedTax: person.finishedTax.filter(({ ofOwner }) => !ofOwner) } : person;
  // One that ended before the first month is no business of this payroll. Of the others: when nothing was taken for it, HR has moved the rest here, or it stays with the Owner.
  const isLeft = company.firstMonth < current && ((!!to && to >= current) || !takenFor(then, company, before)?.gt(0) || staysWithOwner(person, company, before));
  return [...(isLeft ? [before] : []), ...(month.start >= cutOf(person, company, current) || isLast ? [current] : [])];
}
const looksAt = (person: TaxPerson, company: TaxCompany, month: Date, halfYear: Date) => lookedAt(person, company, monthOf(month)).some((one) => isSame(one, halfYear));

/**
 * What a month takes, the oldest half-year first, or the first one that somebody has to decide about. Only half-years that are due:
 * from the month of the cut on, or with the last pay. For a month in which the person works here and has pay. `runEnd`: the
 * last month of a leaver run that has pay (runEndOf). The run is the last pay as a whole, so each of its months is, and only that one says what
 * is moved past it: a month without pay is not asked. What another run took for the same month counts then, because that one can hold it.
 */
export function taxOfMonth(someone: TaxPerson, company: TaxCompany, month: PayMonth, runEnd?: Date): { open: HalfYearTax } | MonthTax {
  // A finished payslip of this month itself has not taken anything from what this month takes.
  const person = { ...someone, finishedTax: someone.finishedTax.filter((one) => one.ofOwner || !!runEnd || !isSame(one.month, month.start)) };
  const last = runEnd ?? (isLastPay(someone, month) ? month.start : null);
  const isLast = last !== null;
  const result: MonthTax = { takes: [], notTaken: [], moved: [], forOwner: [] };
  for (const halfYear of lookedAt(person, company, month, isLast)) {
    const tax = halfYearTax(person, company, halfYear);
    if (!tax) continue;
    // What HR's run of an earlier month took itself stays in it, whatever the Owner has chosen for the rest.
    const isEarlier = tax.settled && isBeforeOwner(person, halfYear, month.start);
    const isTaken = tax.settled && !isEarlier && isTakenByOwner(person, halfYear);
    if (isTaken && hasDraft(person, halfYear)) result.forOwner.push({ tax, about: 'DRAFT' });
    else if (isTaken) {
      // Without what is taken by the choice of the Owner anyway.
      const rest = Prisma.Decimal.min(openRest(tax), roomOf(person, company, halfYear, result.takes).room).minus(amountDue(tax));
      if (rest.gt(0)) result.forOwner.push({ tax, about: 'REST', amount: rest });
    }
    const to = isEarlier ? null : choiceFor(person, halfYear)?.notBefore;
    // With the last pay there is no later one that could ask.
    if (to && to > month.start && !(isLast && tax.open)) {
      const [amount, isLost] = [amountDue(tax), !!last && isSame(month.start, last) && amountDue(tax).gt(0)];
      if (isLost && tax.settled) result.forOwner.push({ tax, about: 'MOVED', amount, to });
      else if (isLost) result.moved.push({ tax, amount, to });
      // Nothing is due by the move alone, and no later pay asks.
      else if (isLast && tax.settled && !isTaken && (!tax.isDue || tax.amount === null)) result.forOwner.push({ tax, about: 'CHOICE' });
      continue;
    }
    if (tax.open) return { open: tax };
    // Without an amount what this run took would be gone, so it waits. The numbers are for the Owner alone.
    if (isEarlier && tax.amount === null) return { open: { ...tax, open: tax.place ? 'NO_INCOME' : 'PLACE', income: null, taken: null, missing: null, why: tax.place ? 'Ask the Owner.' : tax.why } };
    const asked = isEarlier ? restOf(tax) : amountDue(tax);
    const { room, yearly, withOwner } = roomOf(person, company, halfYear, result.takes);
    const amount = Prisma.Decimal.min(asked, room);
    const untold = tax.settled || (withOwner && asked.gt(room));
    if (amount.gt(0)) result.takes.push({ tax, amount, untold });
    if (isEarlier) result.forOwner.push({ tax, about: 'EARLIER', amount, byOwner: takenByOwner(person, halfYear) });
    // Nothing is left to do once it was taken as chosen, or 0 was.
    else if (tax.settled && !isTaken && (!tax.isDue || tax.amount === null || asked.gt(0))) result.forOwner.push({ tax, about: 'CHOICE' });
    // Said once, and not again in every month after it.
    if (asked.gt(amount) && !untold && (amount.gt(0) || isSame(month.start, cutOf(person, company, halfYear)))) result.notTaken.push({ tax, amount: asked.minus(amount), yearly });
  }
  return result;
}

/** What the amount is above what was taken. */
export const restOf = ({ amount, taken }: HalfYearTax): Prisma.Decimal => Prisma.Decimal.max(0, new Prisma.Decimal(amount ?? 0).minus(taken ?? 0));
/** The same by what is proposed now. */
export const openRest = ({ asOfNow, taken }: HalfYearTax): Prisma.Decimal => Prisma.Decimal.max(0, new Prisma.Decimal(asOfNow ?? 0).minus(taken ?? 0));
/** What is still to be taken. */
export const amountDue = (tax: HalfYearTax): Prisma.Decimal => (tax.isDue ? restOf(tax) : ZERO);

/** How much the law still allows for the tax year of a half-year. What nobody has said beside the payslips counts as 0. `withOwner`: a run of the Owner's took some of it. */
function roomOf(person: TaxPerson, company: TaxCompany, halfYear: Date, takes: readonly TaxTake[]): { room: Prisma.Decimal; yearly: number; withOwner: boolean } {
  const start = taxYearStart(halfYear);
  const { yearly } = lawOn(company.law, 'PT_LIMIT', TAMIL_NADU, start)!;
  const halves = [start, monthsLater(start, HALF_YEAR)];
  const taken = halves.map((half) => takenFor(person, company, half) ?? takenOnPayslips(person, half));
  const now = takes.filter(({ tax }) => isSame(taxYearStart(tax.halfYear), start)).map(({ amount }) => amount);
  return { room: Prisma.Decimal.max(0, new Prisma.Decimal(yearly).minus(addUp([...taken, ...now]))), yearly, withOwner: halves.some((half) => isTakenByOwner(person, half)) };
}
/** Whether the most for the tax year keeps something of a half-year back, and a run of the Owner's took some of that most. */
export function isCutByOwner(person: TaxPerson, company: TaxCompany, tax: HalfYearTax): boolean {
  const { room, withOwner } = roomOf(person, company, tax.halfYear, []);
  return withOwner && amountDue(tax).gt(room);
}

function monthsFrom(from: Date, to: Date): Date[] {
  const months: Date[] = [];
  for (let month = from; month <= to; month = monthsLater(month, 1)) months.push(month);
  return months;
}
/** The last month that looks at a half-year: the end of the next one. */
const lastLook = (halfYear: Date): Date => monthsLater(halfYear, 2 * HALF_YEAR - 1);
/** Whether a month still brings the person a payslip. A finished one asks nothing and takes nothing any more. */
const isAhead = (person: TaxPerson, month: Date): boolean => isPaidIn(person, monthOf(month)) && !person.finishedTax.some((one) => !one.isDraft && isSame(one.month, month));

/** The first half-year that a month of the span has to wait for. `from`, `to`: the first days of months. */
export function openTax(person: TaxPerson, company: TaxCompany, from: Date, to: Date): HalfYearTax | null {
  for (let start = from; start <= to; start = monthsLater(start, 1)) {
    if (!isAhead(person, start)) continue;
    const tax = taxOfMonth(person, company, monthOf(start));
    if ('open' in tax) return tax.open;
  }
  return null;
}

/** Whether any month in which the payroll pays the person looks at a half-year. If not, nothing is ever taken for it, and nobody has to decide. */
export const isEverLookedAt = (person: TaxPerson, company: TaxCompany, halfYear: Date): boolean =>
  monthsFrom(later(company.firstMonth, halfYear), lastLook(halfYear)).some((month) => isPaidIn(person, monthOf(month)) && looksAt(person, company, month, halfYear));
/** Whether a payslip that is not finished looks at a half-year, up to a month. Also an older one: its run asks for the decision as well. */
export const isStillLookedAt = (person: TaxPerson, company: TaxCompany, halfYear: Date, to: Date): boolean =>
  monthsFrom(later(company.firstMonth, halfYear), to).some((month) => isAhead(person, month) && looksAt(person, company, month, halfYear));

/** The months whose payslips can still take a half-year. The run of the last month may still be a draft. */
export const aheadFor = (person: TaxPerson, { firstMonth }: TaxCompany, halfYear: Date, today: Date): Date[] =>
  monthsFrom(later(later(firstMonth, halfYear), monthsLater(today, -1)), lastLook(halfYear)).filter((month) => isAhead(person, month));

/**
 * What has to stay of a move once it is taken back. Only the move makes the next half-year look at the rest of a tax of which something was
 * taken already. So there the rest is due with the next pay, or stays with the month that has come. A settled half-year needs no move
 * for it, and has no rest without the choice.
 */
export function moveThatStays(person: TaxPerson, company: TaxCompany, halfYear: Date, today: Date): Date | null {
  const to = choiceFor(person, halfYear)?.notBefore;
  const next = monthsLater(halfYear, HALF_YEAR);
  if (!to || to < next || isSettled(person, halfYear) || !takenFor(person, company, halfYear)?.gt(0)) return null;
  const [first] = aheadFor(person, company, halfYear, today);
  if (!first || first < next) return null;
  return to < first ? to : first;
}

/** The month in which a half-year is due once the later month of HR is taken back. Null: in none any more. */
export function dueWith(person: TaxPerson, company: TaxCompany, halfYear: Date, today: Date): Date | null {
  const notBefore = moveThatStays(person, company, halfYear, today);
  const unmoved = { ...person, choices: person.choices.map((one) => (isSame(one.halfYear, halfYear) ? { ...one, notBefore } : one)) };
  return aheadFor(person, company, halfYear, today).find((month) => looksAt(unmoved, company, month, halfYear)) ?? null;
}

/** The month whose pay takes the next of a half-year, or would once somebody has decided. Null: nothing more is taken. */
export function takenNext(person: TaxPerson, company: TaxCompany, halfYear: Date, today: Date): Date | null {
  const to = choiceFor(person, halfYear)?.notBefore;
  const takes = (month: Date) => {
    if ((to && to > month) || !looksAt(person, company, month, halfYear)) return false;
    const tax = taxOfMonth(person, company, monthOf(month));
    if (!('open' in tax)) return tax.takes.some((take) => isSame(take.tax.halfYear, halfYear));
    // One that somebody has to decide about first holds everything up. A later half-year says nothing about this one, which is looked at before it.
    if (tax.open.halfYear <= halfYear) return true;
    const own = halfYearTax(person, company, halfYear);
    return !!own && amountDue(own).gt(0);
  };
  return aheadFor(person, company, halfYear, today).find(takes) ?? null;
}

/** The months after one in which the tax of a half-year could still be taken. */
export const monthsAfter = (person: TaxPerson, halfYear: Date, month: Date): Date[] => monthsFrom(monthsLater(month, 1), lastLook(halfYear)).filter((one) => isAhead(person, one));

/** The months to which the tax of a half-year can be moved. */
export function laterMonths(person: TaxPerson, company: TaxCompany, halfYear: Date, today: Date): Date[] {
  const due = dueWith(person, company, halfYear, today);
  return due ? monthsAfter(person, halfYear, due) : [];
}

/** `notBefore`: the first of a month. */
export type SentTax = { amount: number | null; notBefore: Date | null; reason: string | null };

/** What was sent for a half-year as it is stored, or a refusal. Null: the choice goes, and the rule counts again. */
export function checkedTaxChoice(person: TaxPerson, company: TaxCompany, halfYear: Date, { amount, notBefore, reason }: SentTax, today: Date): Omit<TaxChoice, 'halfYear'> | null {
  if (person.isFree) throw new ConflictException({ message: `${person.name} is free from professional tax.`, code: 'TAX_FREE' });
  // As if nobody had decided anything: that is what the server says now.
  const tax = halfYearTax({ ...person, choices: [] }, company, halfYear);
  if (!tax) throw refused('halfYear', 'Choose a half-year from the list.');
  const { place, settled } = tax;
  if (tax.open === 'PLACE' || !place) throw new ConflictException({ message: tax.why, code: 'PLACE_NOT_CONFIRMED' });
  const before = choiceFor(person, halfYear);

  if (amount === null && notBefore === null && before) return null;
  // Of a settled half-year only an amount takes a rest.
  if (amount === null && (tax.amount === null || (settled && notBefore))) throw refused('amount', 'Choose an amount.');
  if (amount === null && notBefore === null) return null;
  if (amount !== null) {
    if (tax.amount !== null && !settled && (before?.amount ?? null) === null) throw refused('amount', `Last year's pay gives the amount: ${rupees(tax.amount)}. It can only be taken later.`);
    // What was taken can be the end of it, also when the place has other amounts since.
    const isAsTaken = settled && !!tax.taken?.eq(amount);
    if (amount !== 0 && !isAsTaken && !versionOn(place.rates, halfYear)!.amounts.includes(amount)) throw refused('amount', `Choose one of the amounts of ${place.name}.`);
  }
  const stays = moveThatStays(person, company, halfYear, today);
  if (notBefore && !(stays && isSame(stays, notBefore))) {
    const months = laterMonths(person, company, halfYear, today);
    if (!months.length) throw refused('notBefore', 'No later month can take it any more.');
    if (!months.some((month) => isSame(month, notBefore))) throw refused('notBefore', `Choose a month from ${monthsInWords(months[0], months.at(-1)!)}.`);
  }
  const isProposal = amount !== null && amount === tax.proposal && notBefore === null;
  if (!isProposal && !reason) throw refused('reason', 'Write why.');
  return { amount, proposed: amount === null ? null : tax.proposal, notBefore };
}
