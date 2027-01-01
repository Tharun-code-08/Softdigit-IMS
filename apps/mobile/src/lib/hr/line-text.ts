import { paise } from '@/lib/hr/amounts';
import { eachDay, formatDate, formatMonth, monthsText } from '@/lib/hr/dates';
import { lengthText } from '@/lib/hr/day-text';
import { numberText } from '@/lib/hr/input-text';
import type { WageGroup } from '@/lib/hr/pay-types';
import { rupees } from '@/lib/hr/payroll-format';
import type { ClosedMonth, CompanyPart, CountedWages, LineDetail, LinePart, PayslipFacts, PayslipLine } from '@/lib/hr/run-types';
import { halfYearOf } from '@/lib/hr/salary-text';

/** What a line of a payslip of the new payroll comes from, in words. Every amount is the server's; none is worked out again. The website's features/hr/payroll/month/line-text. */

type Detail<Of extends LineDetail['of']> = Extract<LineDetail, { of: Of }>;
const daysOf = ({ from, to }: { from: string; to: string }) => eachDay(from, to).length;
const isNone = (number: string) => Number(number) === 0;

/** The days come from the closed month, so the pay is cut by the minutes that were not worked. */
function closedMonthText(paid: string, { divisor, cutMinutes, isCapped, isAbsent }: ClosedMonth, { monthDays, reduced }: Detail<'MONTH'>): string {
  const counted = divisor === monthDays ? paid : `${paid}, divided by ${divisor} days without the weekly days off`;
  if (isAbsent) return `${counted}. Absent on every working day, so only the time that was worked is paid`;
  if (!cutMinutes) return counted;
  if (!reduced) return `${counted}, not reduced for ${lengthText(cutMinutes)} that are not paid`;
  return `${counted}, less ${lengthText(cutMinutes)} that are not paid${isCapped ? '. Not more was cut than the share of these in the working time' : ''}`;
}

function monthText(detail: Detail<'MONTH'>): string {
  const { amounts, monthDays, employed, unpaidDays, reduced, closed } = detail;
  const paid = `${amounts.map((piece) => `${rupees(piece.amount)} for ${daysOf(piece)}`).join(' and ')} of ${monthDays} days`;
  if (closed) return closedMonthText(paid, closed, detail);
  if (isNone(unpaidDays)) return paid;
  // Without a single paid day nothing is paid, so then a part that is otherwise paid in full is reduced too.
  const isReduced = reduced || Number(unpaidDays) >= daysOf(employed);
  return `${paid}, ${isReduced ? 'less' : 'not reduced for'} ${numberText('UNPAID_DAYS', unpaidDays)}`;
}

function hoursText({ amounts, hours, freeDays, freeDayHours, rate }: Detail<'HOURS'>): string {
  // Several amounts, or one for only some of the days, make an average.
  const isAverage = amounts.length > 1 || amounts[0]?.amount !== rate;
  const paid = [
    ...(isNone(hours) && !isNone(freeDays) ? [] : [numberText('HOURS', hours)]),
    ...(isNone(freeDays) ? [] : [`${numberText('FREE_DAYS', freeDays)} of ${freeDayHours} hours`]),
  ];
  return `${rupees(rate)} an hour${isAverage ? ' on average,' : ''} for ${paid.join(' and ')}`;
}

function extraText({ pay, rate, hours, extraHours }: Detail<'EXTRA'>): string {
  const anHour = [...(isNone(pay) && !isNone(rate) ? [] : [`${rupees(pay)} ÷ ${numberText('HOURS', hours)}`]), ...(isNone(rate) ? [] : [`${rupees(rate)} an hour`])];
  return `${anHour.length > 1 ? `(${anHour.join(' + ')})` : anHour[0]} × 2 × ${numberText('EXTRA_HOURS', extraHours)}`;
}

const shareText = ({ percent, wages }: { percent: number; wages: string | null }) => `${percent}% of ${wages === null ? 'the wages that count' : rupees(wages)}`;
const PF_ON = { WAGES: '', CEILING: ', the most that counts', FULL_PAY: ', on full pay' };
/** What was taken with another run for the same month. */
const lessBefore = (before: string | null | undefined) => (before && !isNone(before) ? `, less ${rupees(before)} taken with another run` : '');

const leaveText = ({ days, pay, worked, from, to }: Detail<'LEAVE'>) =>
  `${days} ${Number(days) === 1 ? 'day' : 'days'} of unused leave: ${rupees(pay)} of ${from && to ? monthsText(from, to) : 'the last month with work'} ÷ ${worked} days worked × ${days}`;
const missedText = ({ month, employee, paidBy, consent }: Detail<'PF_MISSED'>) =>
  `${rupees(employee)} for ${formatMonth(month)}, paid by the ${paidBy === 'COMPANY' ? 'company' : `employee with the consent ${consent}`}`;
const owedText = ({ month, open, left }: Detail<'OWED'>) =>
  `${rupees(open)} left from ${formatMonth(month)}${isNone(left) ? '' : `. ${rupees(left)} did not fit and is still open.`}`;
const cutText = ({ asked, left, percent }: Detail<'CUT'>) =>
  (percent === null ? `${rupees(asked)} is due. This run does not take it, so it is still open.` : `${rupees(asked)} is due. ${rupees(left)} did not fit into ${percent}% of the pay and is still open.`);

function taxText({ halfYear, place, income, amount, taken, chosen }: Detail<'PROFESSIONAL_TAX'>): string {
  if (amount === null) return `${halfYearOf(halfYear)}, ${place.name}`;
  const year = Number(halfYear.slice(0, 4));
  const from = income === null ? place.name : `${rupees(income)} in half of April ${year - 1} to March ${year}, ${place.name}`;
  const before = taken === null || isNone(taken) ? '' : `. ${rupees(taken)} was taken before`;
  return `${from}: ${rupees(amount)} for ${halfYearOf(halfYear)}${chosen ? ', chosen by HR' : ''}${before}`;
}

/** ": Basic pay ₹700, House rent -₹100" */
const partsText = (parts: readonly LinePart[]) => (parts.length ? `: ${parts.map(({ name, amount }) => `${name} ${rupees(amount)}`).join(', ')}` : '');
function arrearsText({ should, paid, givenUp, parts }: Detail<'ARREARS'>, month: string | null | undefined): string {
  const amounts = should === null || paid === null ? '' : `, ${rupees(paid)} in place of ${rupees(should)}`;
  return `Too little was paid${month ? ` for ${formatMonth(month)}` : ''}${amounts}${partsText(parts)}${isNone(givenUp) ? '' : `. Less ${rupees(givenUp)}, which was given up`}`;
}
const restText = (left: string) => (isNone(left) ? 'Nothing is open any more' : `${rupees(left)} is still open`);
const advanceText = ({ givenOn, open, asked, left }: Detail<'ADVANCE'>, amount: string | undefined) =>
  `Of ${formatDate(givenOn)}, ${rupees(open)} was open.${amount !== undefined && paise(amount) < paise(asked) ? ` ${rupees(asked)} was planned and did not fit whole.` : ''} ${restText(left)}`;
const overpaidText = ({ month, open, left, parts }: Detail<'OVERPAID'>) => `Overpaid in ${formatMonth(month)}, ${rupees(open)} was open${partsText(parts)}. ${restText(left)}`;

type Line = Pick<PayslipLine, 'source' | 'reason' | 'detail'> & Partial<Pick<PayslipLine, 'kind' | 'month' | 'amount'>>;
export function lineText({ kind, source, reason, detail, month, amount }: Line): string {
  const typed = source === 'INPUT' ? `Typed: ${reason ?? ''}` : '';
  switch (detail?.of) {
    case 'LEAVE': return [leaveText(detail), typed].filter(Boolean).join('. ');
    case 'CUT': return [cutText(detail), typed].filter(Boolean).join(' ');
    case 'PF_MISSED': return [missedText(detail), typed].filter(Boolean).join('. ');
  }
  if (typed) return typed;
  if (kind === 'WELFARE_FUND') return 'Once a year, with the pay of this month';
  switch (detail?.of) {
    case 'MONTH': return monthText(detail);
    case 'HOURS': return hoursText(detail);
    case 'EXTRA': return extraText(detail);
    case 'PF': return `${shareText(detail)}${PF_ON[detail.on]}${lessBefore(detail.before)}`;
    case 'ESI': return `${shareText(detail)}, rounded up to the next rupee${lessBefore(detail.before)}`;
    case 'PROFESSIONAL_TAX': return taxText(detail);
    case 'OWED': return owedText(detail);
    case 'ARREARS': return arrearsText(detail, month);
    case 'ADVANCE': return advanceText(detail, amount);
    case 'OVERPAID': return overpaidText(detail);
    case 'DAY_OFF': return `Weekly day off on ${formatDate(detail.date)}, whose week ended in this month: ${numberText('HOURS', detail.hours)} at ${rupees(detail.rate)}`;
    case 'HOLIDAY': return `${detail.days} ${detail.days === '1' ? 'day' : 'days'} at ${rupees(detail.dayPay)}`;
    default: return 'In full, as set in the pay';
  }
}

/** How an earning counted for PF and ESI. */
export const GROUP_TEXT: Record<WageGroup, string> = { FULL: 'counts in full', ALLOWANCE: 'counts as an allowance', NEVER: 'does not count' };
/** What stands below a line of a payslip: what it comes from, and how it counts. */
export const noteOfLine = (line: PayslipLine): string => [lineText(line), ...(line.wageGroup && line.source !== 'ARREARS' ? [GROUP_TEXT[line.wageGroup]] : [])].join(' · ');

export function countedText({ full, allowance, percent, above, counted }: CountedWages): string {
  if (isNone(allowance)) return `${rupees(counted)} count.`;
  const both = `${rupees(full)} in full, and ${rupees(allowance)} in allowances.`;
  return isNone(above)
    ? `${both} That is not more than ${percent}% of both, so ${rupees(counted)} count.`
    : `${both} ${rupees(above)} of these are above ${percent}% of both, so ${rupees(counted)} count.`;
}

/** How much more or less the net pay is than in the month before. */
export function netChangeText(now: string, before: string | null | undefined): string {
  if (before === null || before === undefined) return '—';
  const more = paise(now) - paise(before);
  return more === 0 ? 'None' : `${rupees(Math.abs(more) / 100)} ${more > 0 ? 'more' : 'less'}`;
}

/** "31 of 31 days, 2 unpaid days", and for somebody paid by the hour the hours too. */
export function daysText({ month, employed, unpaid, hours }: PayslipFacts['days']): string {
  return [`${employed} of ${month} days`, ...(isNone(unpaid) ? [] : [numberText('UNPAID_DAYS', unpaid)]), ...(hours === null ? [] : [numberText('HOURS', hours)])].join(', ');
}

type Paid = CompanyPart & { pfAdmin?: string };
const COMPANY_ROWS: readonly (readonly [keyof Paid, string])[] = [
  ['pf', 'PF'], ['pension', 'Pension'], ['insurance', 'Insurance'], ['pfAdmin', 'Admin charge'], ['esi', 'ESI'], ['welfareFund', 'Welfare fund'], ['missedPf', 'PF of earlier months'],
];
/** What the company pays on top, with what it comes to. Empty: nothing. */
export function companyRows(paid: Paid): { label: string; amount: string; isTotal?: true }[] {
  const rows = COMPANY_ROWS.flatMap(([key, label]) => { const amount = paid[key]; return amount && !isNone(amount) ? [{ label, amount }] : []; });
  return rows.length ? [...rows, { label: 'Together', amount: paid.total, isTotal: true }] : [];
}
