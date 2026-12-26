import { type Employee, Prisma } from '@prisma/client';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { hasLeft } from '../../employees/leaving';
import { shopOn, workingPeriod } from '../../hr-setup/roster-day';
import { type FromDay, versionOn } from '../../hr-setup/shift-times';
import { inWords } from '../../hr-setup/refusals';
import type { Named } from '../../hr-setup-list/setup-facts';
import { monthOf, type PayMonth } from '../month-pay';
import type { PricedLine } from '../pay-amounts';
import { dayAfter, dayBefore, daysInclusive, paidDays } from '../pay-lines';
import { monthInWords, monthText } from '../pay-months';
import type { Pf, PfCover } from '../statutory/contributions';
import { esiIn, type EsiLine, pfIn, type PfLine } from '../statutory/covers';
import { type FinishedPay, missedPf } from '../statutory/missed-pf';
import { money } from '../statutory/pay-view';
import { type HalfYearTax, halfYearInWords, monthsAfter, type MonthTax, type TaxCompany, taxOfMonth, type TaxPerson } from '../statutory/professional-tax';
import { expectedYearPay, fullTaxablePay } from '../statutory/tax-year-pay';
import { wholeMonth } from '../statutory/wages';
import { type JobFacts, welfareFund } from '../statutory/welfare-fund';
import type { Advance } from '../owed/advance-plan';
import { takeInExtra } from '../run/other-runs';
import { advanceLines, asTyped, inFullOf, limitOf, type Overpaid, overpaidLines, type Owed, owedLines, payOf, takeDeductions } from './deductions';
import { type MonthLine, monthPay, type MonthPart, NO_MARKS, type PartPay, partPays, type Span, sum, typedLines } from './month-lines';
import { type Covers, coverNotes, deductionNotes, type Note, taxNotes } from './month-notes';
import { addedFor, type Statutory, statutoryLines, statutoryOf, type TakenFor, taxLines, withTaxes } from './statutory';
import { type MonthInput, NUMBER_KINDS, type NumberKind, typedDays, type TypedDays, type Works, wrongNumber } from './typed-inputs';

/** What a month brings one person: the lines of the payslip, or what has to be put right first. No database here. */
export type MonthPerson = TaxPerson & Pick<Employee, 'employeeCode' | 'payType'> & {
  jobLines: (FromDay & JobFacts)[];
  /** Every line that touches the month and is no mistake. */
  lines: PricedLine[];
  /** What is typed for the month and was not taken out. */
  inputs: MonthInput[];
  /** Every decision, also those for later months. */
  pfCovers: PfLine[];
  esiCovers: EsiLine[];
  /** Of earlier months. */
  owed: Owed[];
  /** With something still to be taken, also those whose first cut comes later. */
  advances: Advance[];
  overpaid: Overpaid[];
  finished: FinishedPay[];
  /** Whether a PAN is saved. */
  hasPan: boolean;
};
type Parts = ReadonlyMap<string, MonthPart>;
/**
 * `pfSince`, `esiSince`: null while the company is not registered. `mostPeople`: on the day with the most of them in the 12 months that
 * end with this one. It counts only in the month of the welfare fund.
 */
export type MonthCompany = TaxCompany & { parts: Parts; pfSince: Date | null; esiSince: Date | null; mostPeople: number };
export type PersonMonth = { lines: MonthLine[]; statutory: Statutory; daysWithoutPay: number; notes: Note[] };

export type ProblemCode =
  | 'LAST_DAY_IN_PAST' | 'LEFT_WITHOUT_LAST_DAY' | 'INPUT_DOES_NOT_FIT' | 'NO_PAY_LINES' | 'OLD_PART' | 'PART_NOT_SET' | 'HOURLY_DEDUCTION' | 'CHANGE_ON_FIRST' | 'HOURS_MISSING'
  | 'NOT_DECIDED' | 'PLACE_NOT_CONFIRMED' | 'PT_NOT_DECIDED' | 'SAY_DAYS' | 'OLD_MONTH' | 'LEAVE_DAY_UNKNOWN' | 'NOT_IN_RUN' | 'LAST_DAY_CHANGED';
/** `link`: the page where it is put right. */
export type Problem = { code: ProblemCode; text: string; link: string };

/** The page of a run with this person open. */
export const runPage = ({ id }: Pick<Named, 'id'>, month: PayMonth, part: 'Inputs' | 'Payslips') => `/hr/payroll/runs/${month.ownRunId ?? monthText(month.start)}?part=${part}&open=${id}${month.isEarlier ? `&of=${monthText(month.start)}` : ''}`;

const salaryTab = ({ id }: Pick<Named, 'id'>) => `/hr/employees/${id}?tab=salary`;

const isPaid = ({ notPaidFrom }: MonthPerson, month: PayMonth) => !notPaidFrom || notPaidFrom > month.end;

/** The days of the month for which the payroll pays this person; null: none. */
export function employedIn(person: MonthPerson, month: PayMonth): Span | null {
  const period = isPaid(person, month) ? workingPeriod(person, month.start, month.end) : null;
  return period && { first: period.first, last: period.last! };
}

/** Why somebody is not in a month. `tellsFacts`: what only the Owner and HR know; to others every reason is the same. */
export function whyNotIn(person: MonthPerson, month: PayMonth, tellsFacts: boolean): string {
  if (!tellsFacts) return 'is not in the payroll';
  return isPaid(person, month) ? 'does not work here' : 'is not paid through payroll';
}

const EXTRAS_FOR_NOBODY: readonly unknown[] = ['MANAGER', 'TRAVELLING'] satisfies JobFacts['legalGroup'][];
/** The days on which the person is a manager, or travels for work: extra time, holidays worked and free days of them do not count. */
export function periodsWithoutExtras(person: MonthPerson, month: PayMonth): Span[] {
  const employed = employedIn(person, month);
  return employed ? withoutExtras(person, employed) : [];
}

function withoutExtras(person: Pick<MonthPerson, 'jobLines'>, employed: Span): Span[] {
  const periods: Span[] = [];
  for (let day = employed.first; day <= employed.last; day = dayAfter(day)) {
    if (!EXTRAS_FOR_NOBODY.includes(versionOn(person.jobLines, day)?.legalGroup)) continue;
    const before = periods.at(-1);
    if (before?.last.getTime() === dayBefore(day).getTime()) before.last = day;
    else periods.push({ first: day, last: day });
  }
  return periods;
}

/** How the earnings are paid on each day that has one. A percentage without its other part is none. */
function earningDays(pays: readonly PartPay[], { first, last }: Span): { day: Date; perHour: boolean }[] {
  const earnings = pays.filter(({ part }) => part.type === 'EARNING');
  const days: { day: Date; perHour: boolean }[] = [];
  for (let day = first; day <= last; day = dayAfter(day)) {
    const paid = earnings.filter(({ amounts }) => amounts.some(({ from, to }) => from <= day && day <= to));
    if (paid.length) days.push({ day, perHour: paid.some(({ payType }) => payType === 'HOURLY') });
  }
  return days;
}

function worksIn(person: Pick<MonthPerson, 'name' | 'payType' | 'jobLines'>, pays: readonly PartPay[], employed: Span, month: PayMonth): Works {
  const { name, payType } = person;
  const earnings = pays.filter(({ part }) => part.type === 'EARNING');
  const isPaidBy = (type: PartPay['payType']) => (earnings.length ? earnings.some((pay) => pay.payType === type) : payType === type);
  const [period] = withoutExtras(person, employed);
  const noExtras = !!period && daysInclusive(period.first, period.last) === daysInclusive(employed.first, employed.last);
  return { name, month: month.start, days: daysInclusive(employed.first, employed.last), perMonth: isPaidBy('MONTHLY'), perHour: isPaidBy('HOURLY'), noExtras };
}

/** What decides which numbers can be typed for a person; null: they are not in this month. `employed`: the days that a payslip of the month counts, when there is one. */
export function worksOf(person: MonthPerson, parts: Parts, month: PayMonth, employed = employedIn(person, month)): Works | null {
  return employed && worksIn(person, partPays(person.lines, parts, employed), employed, month);
}

const NUMBERS: Record<NumberKind, [one: string, many: string]> = {
  UNPAID_DAYS: ['unpaid day is', 'unpaid days are'], HOURS: ['hour is', 'hours are'], EXTRA_HOURS: ['extra hour is', 'extra hours are'],
  HOLIDAYS_WORKED: ['holiday worked is', 'holidays worked are'], FREE_DAYS: ['free day is', 'free days are'],
};

const NO_TAX: MonthTax = { takes: [], notTaken: [], moved: [], forOwner: [] };
const OUT: PfCover = { cover: 'OUT', employeeOn: 'CEILING', employerOn: 'CEILING' };
/** What holds in a month, null where nobody has decided. A company that is registered by the last day of the person counts as registered for the whole month. */
export function coversIn({ pfCovers, esiCovers }: MonthPerson, { pfSince, esiSince }: MonthCompany, { start }: PayMonth, lastDay: Date): { [K in keyof Covers]: Covers[K] | null } {
  const isRegistered = (since: Date | null) => !!since && since <= lastDay;
  return { pf: isRegistered(pfSince) ? pfIn(pfCovers, start) : OUT, esi: isRegistered(esiSince) ? (esiIn(esiCovers, start)?.cover ?? null) : 'OUT' };
}

/** For somebody who worked here in the month before too. The first decision holds for every month before it, so that month has one as well. */
function changedCovers(person: MonthPerson, company: MonthCompany, month: PayMonth, now: Covers, link: string): Note[] {
  const before = monthOf(dayBefore(month.start));
  const worked = employedIn(person, before);
  return worked ? coverNotes(coversIn(person, company, before, worked.last) as Covers, now, link) : [];
}

/** What is missing of PF of an earlier month, or null. */
export function missingPf(person: MonthPerson, { pfSince, law }: MonthCompany, month: Date): Pf | null {
  const finished = person.finished.find((pay) => pay.month.getTime() === month.getTime());
  const worked = finished && employedIn(person, monthOf(month));
  return worked ? missedPf(finished, person.pfCovers, pfSince, worked.last, law) : null;
}

/** The company pays the share of the employee too, unless the inspector has agreed that it is taken from the pay. */
function missedLine({ id: inputId, paidBy, consent }: MonthInput, month: Date, { wages, employee, pension, employer, insurance }: Pf): MonthLine {
  return {
    kind: 'PF_MISSED', source: 'INPUT', componentId: null, inputId, owedId: null, name: `PF of ${monthInWords(month)}`, type: 'DEDUCTION', wageGroup: null, ...NO_MARKS,
    amount: paidBy === 'EMPLOYEE' ? employee : new Prisma.Decimal(0),
    detail: {
      of: 'PF_MISSED', month: monthText(month), wages: money(wages), employee: money(employee), pension: money(pension), employer: money(employer), insurance: money(insurance), paidBy: paidBy!, consent,
    },
  };
}

/** As the shops for professional tax: one of which nobody has said the state is in Tamil Nadu. */
function isInTamilNadu(person: MonthPerson, { shops, defaultShopId }: MonthCompany, day: Date): boolean {
  const state = shops.get(shopOn(person, day) ?? defaultShopId ?? '')?.state;
  return !state || state === TAMIL_NADU;
}

/** The earnings of a month and who is in PF and ESI in it, once nothing has to be put right for them. `lines`: the pay and what is typed, with the deductions of both. `lastPaid`: the last day with an earning. */
export type Earned = { employed: Span; works: Works; lines: MonthLine[]; covers: Covers; lastPaid: Date; daysWithoutPay: number };

/** What finished payslips of other runs have for a month that none of them holds: typed earnings, and the PF and ESI on them. */
export type Before = { lines: Pick<MonthLine, 'wageGroup' | 'amount' | 'taxable'>[]; taken: TakenFor };
/**
 * How a payslip differs from one that is alone in its month. `withoutPay`: it has no pay of the month itself, only what is typed for its run and
 * what earlier months bring. `settled`: PF and ESI of a month that is held, worked out with it; their lines stand among the arrears then.
 * `isExtra`: a payslip of an extra run, which takes no more than it must. `runEnd`: as in taxOfMonth.
 */
export type SlipKind = { before?: Before; withoutPay?: boolean; settled?: Statutory; isExtra?: boolean; runEnd?: Date };

/**
 * The payslip of somebody in whose month nothing has to be put right. `arrears`: the lines for earlier months that go on it. `tax`: the
 * professional tax.
 */
function payslipOf(person: MonthPerson, company: MonthCompany, month: PayMonth, { employed, lines, covers: { pf, esi }, lastPaid }: Earned, arrears: readonly MonthLine[], tax: MonthTax, { before, withoutPay = false, settled, isExtra = false }: SlipKind) {
  const { parts, law } = company;
  // Every earning has a kind here, so its wages are known. Without pay on the day there are none.
  const whole = wholeMonth(person.lines, parts, law, lastPaid);
  const fullMonth = typeof whole === 'string' ? new Prisma.Decimal(0) : whole.wages!;
  const sideOf = (some: readonly MonthLine[], side: MonthLine['type']) => some.filter(({ type }) => type === side);
  const earnings = [...sideOf(lines, 'EARNING'), ...sideOf(arrears, 'EARNING')];
  const pay = payOf(earnings);
  const job = versionOn(person.jobLines, month.end);
  // The fund comes with the pay of the month.
  const fund = withoutPay ? null : welfareFund({ ...person, isInTamilNadu: isInTamilNadu(person, company, month.end), job, monthWages: fullMonth, gross: pay }, company.mostPeople, law, month);
  // Arrears are wages of their own month.
  const all = settled ?? statutoryOf([...lines, ...(before?.lines ?? [])], fullMonth, { pf, esi: esi !== 'OUT' }, law, month.end);
  const statutory = withTaxes(before ? addedFor(all, before.taken) : all, tax.takes, fund, law, month);
  const deductions = [...(settled ? [] : statutoryLines(all, law, month.end, before?.taken)), ...sideOf(arrears, 'DEDUCTION'), ...taxLines(tax.takes, fund, law, month), ...sideOf(lines, 'DEDUCTION')];
  const inFull = inFullOf(deductions);
  const limits = lawOn(law, 'ADVANCE_LIMITS', TAMIL_NADU, month.end);
  const typedOrInPay = asTyped(deductions.filter((line) => !inFull.includes(line)), person, employed);
  const ifRoom = [
    ...(limits ? advanceLines(person.advances, pay, month.start, limits) : []), ...overpaidLines(person.overpaid), ...owedLines(person.owed, parts),
    ...typedOrInPay,
  ];
  const { percent } = lawOn(law, 'DEDUCTIONS_LIMIT', TAMIL_NADU, month.end)!;
  const limit = limitOf(pay, percent);
  const taken = isExtra ? takeInExtra([...inFull, ...typedOrInPay]) : takeDeductions(limit, percent, inFull, ifRoom);
  const usual = fullTaxablePay(person.lines, parts, lastPaid);
  // The month itself counts once: with this payslip, with the one that holds it, or as it is usually paid.
  const ofMonth = withoutPay ? (person.finishedTax.find((one) => one.month.getTime() === month.start.getTime())?.taxablePay ?? usual) : new Prisma.Decimal(0);
  const taxable = sum([taxableOf(earnings), ofMonth, ...(before?.lines ?? []).filter((line) => line.taxable).map(({ amount }) => amount)]);
  const expected = expectedYearPay(person, company.firstMonth, month, taxable, usual);
  const hasTyped = inFull.some(({ kind }) => kind === 'INCOME_TAX');
  const [typed, salary] = [runPage(person, month, 'Inputs'), salaryTab(person)];
  // A rest that the Owner chose is moved by nobody else.
  const canMove = tax.takes.some((take) => !take.tax.settled && monthsAfter(person, take.tax.halfYear, month.start).length > 0);
  const notes = [
    ...deductionNotes(earnings, taken, inFull, limit, percent, typed, canMove ? salary : null),
    ...taxNotes(tax, { expected, hasTyped, hasPan: person.hasPan }, law, month, { typed, salary, form: `/hr/employees/${person.id}/edit` }),
  ];
  return { lines: [...earnings, ...taken], statutory, notes };
}

/** What of the earnings counts for professional tax, and what is taxable pay. Arrears say it themselves. */
export const ptIncomeOf = (earnings: readonly MonthLine[]): Prisma.Decimal => sum(earnings.flatMap(({ countsForPt, amount, detail }) => (countsForPt ? [detail?.of === 'ARREARS' ? new Prisma.Decimal(detail.forPt) : amount] : [])));
export const taxableOf = (earnings: readonly MonthLine[]): Prisma.Decimal => sum(earnings.flatMap(({ taxable, amount, detail }) => (taxable ? [detail?.of === 'ARREARS' ? new Prisma.Decimal(detail.taxable) : amount] : [])));

/** Nobody earns so much in a month. Far below what a column holds, so the totals of a run with many people fit as well. */
const MOST = 999_999_999.99;
/** The sums hold every line, because none is below 0. */
const isTooMuch = (lines: readonly MonthLine[]): boolean =>
  (['EARNING', 'DEDUCTION'] as const).some((type) => sum(lines.filter((line) => line.type === type).map(({ amount }) => amount)).gt(MOST));

/** What somebody has to do about professional tax before a month can be calculated. */
export function openTaxProblem({ open, halfYear, why, settled }: HalfYearTax, salary: string, firstMonth: Date): Problem {
  if (open === 'PLACE') return { code: 'PLACE_NOT_CONFIRMED', text: why, link: '/hr/payroll/setup' };
  // The tab shows it to nobody but the Owner, so the page of the person is enough.
  if (settled) return { code: 'PT_NOT_DECIDED', text: `Ask the Owner. Only the Owner chooses the professional tax for ${halfYearInWords(halfYear)}.`, link: salary.split('?')[0] };
  if (open === 'NOT_SAID') return { code: 'PT_NOT_DECIDED', text: why, link: `/hr/payroll/opening?month=${monthText(firstMonth)}` };
  return { code: 'PT_NOT_DECIDED', text: `Nobody has ${open === 'CONFIRM' ? 'confirmed' : 'chosen'} the professional tax for ${halfYearInWords(halfYear)} yet.`, link: salary };
}

export const problem = (code: ProblemCode, text: string, link: string): { problem: Problem } => ({ problem: { code, text, link } });
/** To others the same for all of them, or one that they see decided would tell them about the others. */
export const undecided = (person: Named) => problem('NOT_DECIDED', `Something about ${person.name} is not decided yet. The Owner and HR see what it is.`, salaryTab(person));

/** What decides the pay of some days: how it was agreed, and what is typed. */
export type PayPerson = Pick<MonthPerson, 'id' | 'name' | 'payType' | 'jobLines' | 'lines' | 'inputs'>;
/** `days`: those with an earning. */
export type Pay = { pays: PartPay[]; works: Works; numbers: TypedDays; days: { day: Date; perHour: boolean }[] };

/** What the pay of these days is made from, or what has to be put right before it can be worked out. `month`: the one that the days lie in. */
export function payIn(person: PayPerson, parts: Parts, month: PayMonth, employed: Span): Pay | { problem: Problem } {
  const { inputs } = person;
  const [salary, typed] = [salaryTab(person), runPage(person, month, 'Inputs')];
  const inThisMonth = monthInWords(month.start);
  const pays = partPays(person.lines, parts, employed);
  const works = worksIn(person, pays, employed, month);
  for (const kind of NUMBER_KINDS) {
    const number = inputs.find((input) => input.kind === kind)?.number;
    const wrong = number && wrongNumber(kind, number, works);
    if (wrong) return problem('INPUT_DOES_NOT_FIT', `${number.toString()} ${NUMBERS[kind][number.eq(1) ? 0 : 1]} typed. ${wrong.text}`, typed);
  }

  const days = earningDays(pays, employed);
  if (!days.length) return problem('NO_PAY_LINES', `No pay is set for ${inThisMonth}.`, salary);
  const typedParts = inputs.flatMap(({ componentId }) => (componentId ? parts.get(componentId)! : []));
  const isOld = ({ kind }: MonthPart) => kind === 'OLD_STATUTORY';
  const old = (part: MonthPart) => `"${part.name}" is a deduction of the payroll of before.`;
  const oldPay = pays.find(({ part }) => isOld(part));
  if (oldPay) return problem('OLD_PART', `${old(oldPay.part)} End it before ${inThisMonth}.`, salary);
  const oldInput = typedParts.find(isOld);
  if (oldInput) return problem('OLD_PART', `${old(oldInput)} Take it out.`, typed);
  const withoutKind = [...pays.map(({ part }) => part), ...typedParts].find(({ kind }) => !kind);
  if (withoutKind) return problem('PART_NOT_SET', `"${withoutKind.name}" has no kind yet.`, '/hr/payroll/components');
  const perHour = pays.find(({ part, payType }) => part.type === 'DEDUCTION' && payType === 'HOURLY');
  if (perHour) return problem('HOURLY_DEDUCTION', `"${perHour.part.name}" is typed per hour. A deduction is always per month now: set it again.`, salary);
  const change = days.find((day) => day.perHour !== days[0].perHour);
  if (change) {
    return problem('CHANGE_ON_FIRST', `The pay changes between per month and per hour on ${inWords(change.day)}. With typed days it can change only on the first of a month.`, salary);
  }

  const numbers = typedDays(inputs);
  if (works.perHour && !numbers.hours) return problem('HOURS_MISSING', 'Paid per hour, and no hours are typed. Type 0 when there were none.', typed);
  if (works.perMonth && numbers.extraHours.gt(0) && !numbers.hours?.gt(0)) {
    return problem('HOURS_MISSING', 'Extra hours are typed without normal hours, and their rate is the pay divided by them.', typed);
  }
  return { pays, works, numbers, days };
}

/** Whether somebody comes up in a month at all: they work here, something is typed, or their last working day has to be put right. */
export const comesUpIn = (person: MonthPerson, month: PayMonth): boolean => !!employedIn(person, month) || person.inputs.length > 0 || (isPaid(person, month) && !!wrongLastDay(person, month));

/** The first half of a payslip. Null: not in this run. `tellsFacts`: as in whyNotIn. */
export function monthEarnings(person: MonthPerson, company: MonthCompany, month: PayMonth, tellsFacts = true): Earned | { problem: Problem } | null {
  const { name, inputs } = person;
  const { parts } = company;
  const typed = runPage(person, month, 'Inputs');

  const lastDay = isPaid(person, month) ? wrongLastDay(person, month) : null;
  if (lastDay) return problem(lastDay, lastDay === 'LAST_DAY_IN_PAST' ? 'Still active, but the last working day is in the past.' : 'Has left, but no last working day is set.', `/hr/employees/${person.id}?tab=job`);

  const employed = employedIn(person, month);
  if (!employed) {
    return inputs.length ? problem('INPUT_DOES_NOT_FIT', `Something is typed for ${monthInWords(month.start)}, but ${name} ${whyNotIn(person, month, tellsFacts)} then. Take it out.`, typed) : null;
  }
  const pay = payIn(person, parts, month, employed);
  if ('problem' in pay) return pay;

  const { pf, esi } = coversIn(person, company, month, employed.last);
  if (!pf || !esi) return tellsFacts ? problem('NOT_DECIDED', `Nobody has decided yet whether ${name} is in ${pf ? 'ESI' : 'PF'}.`, salaryTab(person)) : undecided(person);
  const missed: MonthLine[] = [];
  for (const input of inputs) {
    if (!input.missedMonth) continue;
    const missing = missingPf(person, company, input.missedMonth);
    if (!missing) return problem('INPUT_DOES_NOT_FIT', `PF of ${monthInWords(input.missedMonth)} is typed, but nothing is missing for that month any more. Take it out.`, typed);
    missed.push(missedLine(input, input.missedMonth, missing));
  }
  const { pays, works, numbers, days } = pay;
  const lines = [...monthPay(pays, numbers, employed, month), ...typedLines(inputs, parts), ...missed];
  return { employed, works, lines, covers: { pf, esi }, lastPaid: days.at(-1)!.day, daysWithoutPay: works.days - days.length };
}

/** The second half: PF, ESI, the taxes and all deductions. `arrears`: the lines for earlier months that go on this payslip. */
export function slipOf(person: MonthPerson, company: MonthCompany, month: PayMonth, earned: Earned, arrears: readonly MonthLine[] = [], tellsFacts = true, kind: SlipKind = {}): PersonMonth | { problem: Problem } {
  const salary = salaryTab(person);
  // Without pay the tax waits for the next one, and in an extra run for the monthly one.
  const hasPay = !kind.isExtra && payOf([...earned.lines, ...arrears].filter(({ type }) => type === 'EARNING')).gt(0);
  const tax = hasPay ? taxOfMonth(person, company, month, kind.runEnd) : NO_TAX;
  if ('open' in tax) return tellsFacts || tax.open.open === 'PLACE' ? { problem: openTaxProblem(tax.open, salary, company.firstMonth) } : undecided(person);
  const payslip = payslipOf(person, company, month, earned, arrears, tax, kind);
  // One such payslip could not be saved, and would stop the run for everybody.
  if (isTooMuch(payslip.lines)) {
    return problem('INPUT_DOES_NOT_FIT', `The amounts for ${monthInWords(month.start)} are too large for a payslip. Look at the hours and amounts that are typed.`, runPage(person, month, 'Inputs'));
  }
  return { ...payslip, daysWithoutPay: earned.daysWithoutPay, notes: [...payslip.notes, ...(kind.withoutPay ? [] : changedCovers(person, company, month, earned.covers, salary))] };
}

/** One month by itself. Null: not in this run. `daysWithoutPay`: days on which the person works here and has no earning. `tellsFacts`: as in whyNotIn. */
export function personMonth(person: MonthPerson, company: MonthCompany, month: PayMonth, tellsFacts = true, runEnd?: Date): PersonMonth | { problem: Problem } | null {
  const earned = monthEarnings(person, company, month, tellsFacts);
  return earned && !('problem' in earned) ? slipOf(person, company, month, earned, [], tellsFacts, { runEnd }) : earned;
}

/** As in the payroll of before: only while there is pay for the month, or everybody who ever left would be named each time. */
function wrongLastDay(person: MonthPerson, month: PayMonth): 'LAST_DAY_IN_PAST' | 'LEFT_WITHOUT_LAST_DAY' | null {
  // The days they would work here without the last day, or although they have left.
  const period = workingPeriod({ ...person, exitDate: null, status: 'ACTIVE', isActive: true }, month.start, month.end);
  if (!period || !person.lines.some((line) => paidDays(line, { from: period.first, to: period.last }))) return null;
  if (hasLeft(person)) return person.exitDate ? null : 'LEFT_WITHOUT_LAST_DAY';
  return person.status === 'ACTIVE' && !workingPeriod(person, month.start, month.end) ? 'LAST_DAY_IN_PAST' : null;
}
