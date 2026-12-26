import type { FullPayslipLine, LineDetail } from '@/hooks/use-payroll';
import { eachDay } from '../../data/dates';
import { rupees } from '../payroll-format';
import { numberText } from './input-text';

/** What a line of a payslip of the new payroll comes from, in words. Every amount is the server's; none is worked out again. */

const daysOf = ({ from, to }: { from: string; to: string }) => eachDay(from, to).length;
const isNone = (number: string) => Number(number) === 0;

function monthText({ amounts, monthDays, employed, unpaidDays, reduced }: Extract<LineDetail, { of: 'MONTH' }>): string {
  const paid = `${amounts.map((piece) => `${rupees(piece.amount)} for ${daysOf(piece)}`).join(' and ')} of ${monthDays} days`;
  if (isNone(unpaidDays)) return paid;
  // Without a single paid day nothing is paid, so then a part that is otherwise paid in full is reduced too.
  const isReduced = reduced || Number(unpaidDays) >= daysOf(employed);
  return `${paid}, ${isReduced ? 'less' : 'not reduced for'} ${numberText('UNPAID_DAYS', unpaidDays)}`;
}

function hoursText({ amounts, hours, freeDays, freeDayHours, rate }: Extract<LineDetail, { of: 'HOURS' }>): string {
  // Several amounts, or one for only some of the days, make an average.
  const isAverage = amounts.length > 1 || amounts[0].amount !== rate;
  const paid = [
    ...(isNone(hours) && !isNone(freeDays) ? [] : [numberText('HOURS', hours)]),
    ...(isNone(freeDays) ? [] : [`${numberText('FREE_DAYS', freeDays)} of ${freeDayHours} hours`]),
  ];
  return `${rupees(rate)} an hour${isAverage ? ' on average,' : ''} for ${paid.join(' and ')}`;
}

function extraText({ pay, rate, hours, extraHours }: Extract<LineDetail, { of: 'EXTRA' }>): string {
  const anHour = [...(isNone(pay) && !isNone(rate) ? [] : [`${rupees(pay)} ÷ ${numberText('HOURS', hours)}`]), ...(isNone(rate) ? [] : [`${rupees(rate)} an hour`])];
  return `${anHour.length > 1 ? `(${anHour.join(' + ')})` : anHour[0]} × 2 × ${numberText('EXTRA_HOURS', extraHours)}`;
}

export function lineText({ source, reason, detail }: Pick<FullPayslipLine, 'source' | 'reason' | 'detail'>): string {
  if (source === 'INPUT') return `Typed: ${reason ?? ''}`;
  switch (detail?.of) {
    case 'MONTH': return monthText(detail);
    case 'HOURS': return hoursText(detail);
    case 'EXTRA': return extraText(detail);
    case 'HOLIDAY': return `${detail.days} ${detail.days === '1' ? 'day' : 'days'} at ${rupees(detail.dayPay)}`;
    default: return 'In full, as set in the pay';
  }
}
