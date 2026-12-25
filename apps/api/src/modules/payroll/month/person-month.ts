import type { Employee, HrJobLine } from '@prisma/client';
import { hasLeft } from '../../employees/leaving';
import { type Employment, workingPeriod } from '../../hr-setup/roster-day';
import { type FromDay, versionOn } from '../../hr-setup/shift-times';
import { inWords } from '../../hr-setup/refusals';
import type { Named } from '../../hr-setup-list/setup-facts';
import type { PayMonth } from '../month-pay';
import type { PricedLine } from '../pay-amounts';
import { dayAfter, dayBefore, daysInclusive, paidDays } from '../pay-lines';
import { monthInWords, monthText } from '../pay-months';
import { type MonthLine, monthPay, type MonthPart, type PartPay, partPays, type Span, typedLines } from './month-lines';
import { type MonthInput, NUMBER_KINDS, type NumberKind, typedDays, type Works, wrongNumber } from './typed-inputs';

/** What a month brings one person: the lines of the payslip, or what has to be put right first. No database here. */
export type MonthPerson = Named & Employment & Pick<Employee, 'employeeCode' | 'payType'> & {
  /** The first of the month from which on the payroll does not pay this person. */
  notPaidFrom: Date | null;
  jobLines: (FromDay & Pick<HrJobLine, 'legalGroup'>)[];
  /** Every line that touches the month and is no mistake. */
  lines: PricedLine[];
  /** What is typed for the month and was not taken out. */
  inputs: MonthInput[];
};
type Parts = ReadonlyMap<string, MonthPart>;

export type ProblemCode =
  | 'LAST_DAY_IN_PAST' | 'LEFT_WITHOUT_LAST_DAY' | 'INPUT_DOES_NOT_FIT' | 'NO_PAY_LINES' | 'OLD_PART' | 'PART_NOT_SET' | 'HOURLY_DEDUCTION' | 'CHANGE_ON_FIRST' | 'HOURS_MISSING';
/** `link`: the page where it is put right. */
export type Problem = { code: ProblemCode; text: string; link: string };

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

const EXTRAS_FOR_NOBODY: readonly unknown[] = ['MANAGER', 'TRAVELLING'] satisfies HrJobLine['legalGroup'][];
/** The days on which the person is a manager, or travels for work: extra time, holidays worked and free days of them do not count. */
export function periodsWithoutExtras(person: MonthPerson, month: PayMonth): Span[] {
  const employed = employedIn(person, month);
  const periods: Span[] = [];
  if (!employed) return periods;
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

function worksIn(person: MonthPerson, pays: readonly PartPay[], employed: Span, month: PayMonth): Works {
  const { name, payType } = person;
  const earnings = pays.filter(({ part }) => part.type === 'EARNING');
  const isPaidBy = (type: PartPay['payType']) => (earnings.length ? earnings.some((pay) => pay.payType === type) : payType === type);
  const [period] = periodsWithoutExtras(person, month);
  const noExtras = !!period && daysInclusive(period.first, period.last) === daysInclusive(employed.first, employed.last);
  return { name, month: month.start, days: daysInclusive(employed.first, employed.last), perMonth: isPaidBy('MONTHLY'), perHour: isPaidBy('HOURLY'), noExtras };
}

/** What decides which numbers can be typed for a person; null: they are not in this month. */
export function worksOf(person: MonthPerson, parts: Parts, month: PayMonth): Works | null {
  const employed = employedIn(person, month);
  return employed && worksIn(person, partPays(person.lines, parts, employed), employed, month);
}

const NUMBERS: Record<NumberKind, [one: string, many: string]> = {
  UNPAID_DAYS: ['unpaid day is', 'unpaid days are'], HOURS: ['hour is', 'hours are'], EXTRA_HOURS: ['extra hour is', 'extra hours are'],
  HOLIDAYS_WORKED: ['holiday worked is', 'holidays worked are'], FREE_DAYS: ['free day is', 'free days are'],
};

/** Null: not in this run. `daysWithoutPay`: days on which the person works here and has no earning. `tellsFacts`: as in whyNotIn. */
export function personMonth(person: MonthPerson, parts: Parts, month: PayMonth, tellsFacts = true): { lines: MonthLine[]; daysWithoutPay: number } | { problem: Problem } | null {
  const { id, name, inputs } = person;
  const [job, salary] = ['job', 'salary'].map((tab) => `/hr/employees/${id}?tab=${tab}`);
  const typed = `/hr/payroll/runs/${monthText(month.start)}?part=Inputs&open=${id}`;
  const inThisMonth = monthInWords(month.start);
  const problem = (code: ProblemCode, text: string, link: string) => ({ problem: { code, text, link } });

  const lastDay = isPaid(person, month) ? wrongLastDay(person, month) : null;
  if (lastDay) return problem(lastDay, lastDay === 'LAST_DAY_IN_PAST' ? 'Still active, but the last working day is in the past.' : 'Has left, but no last working day is set.', job);

  const employed = employedIn(person, month);
  if (!employed) {
    return inputs.length ? problem('INPUT_DOES_NOT_FIT', `Something is typed for ${inThisMonth}, but ${name} ${whyNotIn(person, month, tellsFacts)} then. Take it out.`, typed) : null;
  }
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
  const change = days.find(({ perHour }) => perHour !== days[0].perHour);
  if (change) {
    return problem('CHANGE_ON_FIRST', `The pay changes between per month and per hour on ${inWords(change.day)}. With typed days it can change only on the first of a month.`, salary);
  }

  const numbers = typedDays(inputs);
  if (works.perHour && !numbers.hours) return problem('HOURS_MISSING', 'Paid per hour, and no hours are typed. Type 0 when there were none.', typed);
  if (works.perMonth && numbers.extraHours.gt(0) && !numbers.hours?.gt(0)) {
    return problem('HOURS_MISSING', 'Extra hours are typed without normal hours, and their rate is the pay divided by them.', typed);
  }
  return { lines: [...monthPay(pays, numbers, employed, month), ...typedLines(inputs, parts)], daysWithoutPay: works.days - days.length };
}

/** As in the payroll of before: only while there is pay for the month, or everybody who ever left would be named each time. */
function wrongLastDay(person: MonthPerson, month: PayMonth): 'LAST_DAY_IN_PAST' | 'LEFT_WITHOUT_LAST_DAY' | null {
  // The days they would work here without the last day, or although they have left.
  const period = workingPeriod({ ...person, exitDate: null, status: 'ACTIVE', isActive: true }, month.start, month.end);
  if (!period || !person.lines.some((line) => paidDays(line, { from: period.first, to: period.last }))) return null;
  if (hasLeft(person)) return person.exitDate ? null : 'LEFT_WITHOUT_LAST_DAY';
  return person.status === 'ACTIVE' && !workingPeriod(person, month.start, month.end) ? 'LAST_DAY_IN_PAST' : null;
}
