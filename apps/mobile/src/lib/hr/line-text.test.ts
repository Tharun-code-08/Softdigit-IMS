import { describe, expect, it } from 'vitest';
import { numberText } from './input-text';
import { companyRows, countedText, daysText, lineText, netChangeText, noteOfLine } from './line-text';
import type { CompanyPart, LineDetail, PayslipLine } from './run-types';

/** The cases of the website's line-text.test.ts, and what only this app puts together. */
const november = { from: '2026-11-01', to: '2026-11-30' };
const all = (amount: string) => [{ ...november, amount }];
const month = (more: object = {}): LineDetail => ({ of: 'MONTH', amounts: all('22000.00'), monthDays: 30, employed: november, unpaidDays: '0', reduced: true, ...more });
const hours = (more: object = {}): LineDetail => ({ of: 'HOURS', amounts: all('90.00'), employed: november, hours: '176', freeDays: '0', freeDayHours: 8, rate: '90.00', ...more });
const extra = (more: object = {}): LineDetail => ({ of: 'EXTRA', pay: '18000.00', rate: '0.00', hours: '208', extraHours: '2', ...more });
const inTwo = (first: string, second: string) => [{ from: '2026-11-01', to: '2026-11-15', amount: first }, { from: '2026-11-16', to: '2026-11-30', amount: second }];
const tax = (more: object = {}): LineDetail => ({ of: 'PROFESSIONAL_TAX', halfYear: '2026-10-01', place: { id: 'p1', name: 'Chennai' }, income: 108000, amount: 1095, taken: '0.00', chosen: false, ...more });

const LINES: [string, LineDetail | null, string][] = [
  ['a whole month', month(), '₹22,000 for 30 of 30 days'],
  ['unpaid days', month({ unpaidDays: '2' }), '₹22,000 for 30 of 30 days, less 2 unpaid days'],
  ['a closed month', month({ closed: { divisor: 30, cutMinutes: 0, isCapped: false, isAbsent: false } }), '₹22,000 for 30 of 30 days'],
  ['minutes that a closed month does not pay', month({ unpaidDays: '2', closed: { divisor: 25, cutMinutes: 45, isCapped: false, isAbsent: false } }), '₹22,000 for 30 of 30 days, divided by 25 days without the weekly days off, less 45 minutes that are not paid'],
  ['less than day by day', month({ closed: { divisor: 30, cutMinutes: 90, isCapped: true, isAbsent: false } }), '₹22,000 for 30 of 30 days, less 1 h 30 min that are not paid. Not more was cut than the share of these in the working time'],
  ['a closed month in which nobody came', month({ unpaidDays: '30', closed: { divisor: 30, cutMinutes: 12000, isCapped: false, isAbsent: true } }), '₹22,000 for 30 of 30 days. Absent on every working day, so only the time that was worked is paid'],
  ['a day off of the month before', { of: 'DAY_OFF', date: '2026-10-31', hours: '8', rate: '90.00' }, 'Weekly day off on 31 Oct 2026, whose week ended in this month: 8 hours at ₹90'],
  ['half an unpaid day', month({ unpaidDays: '0.5' }), '₹22,000 for 30 of 30 days, less 0.5 unpaid days'],
  ['a part that is paid in full', month({ amounts: all('2000.00'), unpaidDays: '2', reduced: false }), '₹2,000 for 30 of 30 days, not reduced for 2 unpaid days'],
  ['a part that is paid in full, without a paid day', month({ amounts: all('2000.00'), unpaidDays: '30', reduced: false }), '₹2,000 for 30 of 30 days, less 30 unpaid days'],
  ['a raise', month({ amounts: inTwo('18000.00', '21000.00'), unpaidDays: '1' }), '₹18,000 for 15 and ₹21,000 for 15 of 30 days, less 1 unpaid day'],
  ['somebody who joined', month({ amounts: [{ from: '2026-11-18', to: '2026-11-30', amount: '18000.00' }], employed: { from: '2026-11-18', to: '2026-11-30' } }), '₹18,000 for 13 of 30 days'],
  ['hours and free days', hours({ freeDays: '5' }), '₹90 an hour for 176 hours and 5 free days of 8 hours'],
  ['hours alone', hours({ hours: '1' }), '₹90 an hour for 1 hour'],
  ['free days alone', hours({ hours: '0', freeDays: '1' }), '₹90 an hour for 1 free day of 8 hours'],
  ['no hours at all', hours({ hours: '0' }), '₹90 an hour for 0 hours'],
  ['a raise by the hour', hours({ amounts: inTwo('90.00', '100.00'), hours: '200', rate: '95.00' }), '₹95 an hour on average, for 200 hours'],
  ['a part that is paid by the hour on some days only', hours({ amounts: [{ from: '2026-11-16', to: '2026-11-30', amount: '10.00' }], hours: '200', rate: '5.00' }), '₹5 an hour on average, for 200 hours'],
  ['a free day that counted other hours', hours({ hours: '0', freeDays: '2', freeDayHours: 7 }), '₹90 an hour for 2 free days of 7 hours'],
  ['extra hours of a month', extra(), '₹18,000 ÷ 208 hours × 2 × 2 extra hours'],
  ['extra hours by the hour', extra({ pay: '0.00', rate: '90.00', hours: '176', extraHours: '4' }), '₹90 an hour × 2 × 4 extra hours'],
  ['extra hours of both', extra({ pay: '933.33', rate: '90.00', hours: '200', extraHours: '1' }), '(₹933.33 ÷ 200 hours + ₹90 an hour) × 2 × 1 extra hour'],
  ['extra hours without a paid day', extra({ pay: '0.00' }), '₹0 ÷ 208 hours × 2 × 2 extra hours'],
  ['one holiday', { of: 'HOLIDAY', dayPay: '600.00', days: '1' }, '1 day at ₹600'],
  ['two holidays', { of: 'HOLIDAY', dayPay: '650.50', days: '2' }, '2 days at ₹650.50'],
  ['PF', { of: 'PF', percent: 12, wages: '13067.00', on: 'WAGES' }, '12% of ₹13,067'],
  ['PF on the most that counts', { of: 'PF', percent: 12, wages: '25000.00', on: 'CEILING' }, '12% of ₹25,000, the most that counts'],
  ['PF on full pay', { of: 'PF', percent: 12, wages: '40000.00', on: 'FULL_PAY' }, '12% of ₹40,000, on full pay'],
  ['ESI', { of: 'ESI', percent: 0.75, wages: '13066.67' }, '0.75% of ₹13,066.67, rounded up to the next rupee'],
  ['professional tax', tax(), '₹1,08,000 in half of April 2025 to March 2026, Chennai: ₹1,095 for October 2026 to March 2027'],
  ['professional tax that HR chose, with a part taken before', tax({ income: null, chosen: true, taken: '500.00' }), 'Chennai: ₹1,095 for October 2026 to March 2027, chosen by HR. ₹500 was taken before'],
  ['professional tax that says only what this month takes', tax({ amount: null, taken: null }), 'October 2026 to March 2027, Chennai'],
  ['a deduction that did not fit', { of: 'CUT', asked: '8000.00', left: '1295.00', percent: 50 }, '₹8,000 is due. ₹1,295 did not fit into 50% of the pay and is still open.'],
  ['a deduction that this run does not take', { of: 'CUT', asked: '100.00', left: '100.00', percent: null }, '₹100 is due. This run does not take it, so it is still open.'],
  ['what an earlier month left', { of: 'OWED', month: '2026-11', open: '1295.00', left: '0.00' }, '₹1,295 left from November 2026'],
  ['what an earlier month left, and still does not fit', { of: 'OWED', month: '2026-11', open: '1295.00', left: '295.00' }, '₹1,295 left from November 2026. ₹295 did not fit and is still open.'],
  ['PF of which another run took a part', { of: 'PF', percent: 12, wages: '18000.00', on: 'WAGES', before: '300.00' }, '12% of ₹18,000, less ₹300 taken with another run'],
  ['PF of which no other run took anything', { of: 'PF', percent: 12, wages: '18000.00', on: 'WAGES', before: '0.00' }, '12% of ₹18,000'],
  ['PF whose wages are not told', { of: 'PF', percent: 12, wages: null, on: 'WAGES', before: null }, '12% of the wages that count'],
  ['ESI whose wages are not told', { of: 'ESI', percent: 0.75, wages: null, before: null }, '0.75% of the wages that count, rounded up to the next rupee'],
  ['an advance', { of: 'ADVANCE', givenOn: '2026-12-03', open: '4000.00', asked: '2000.00', left: '2000.00' }, 'Of 3 Dec 2026, ₹4,000 was open. ₹2,000 is still open'],
  ['the last of an advance', { of: 'ADVANCE', givenOn: '2026-12-03', open: '2000.00', asked: '2000.00', left: '0.00' }, 'Of 3 Dec 2026, ₹2,000 was open. Nothing is open any more'],
  ['pay that was too much', { of: 'OVERPAID', month: '2026-11', open: '600.00', left: '0.00', found: true, parts: [{ componentId: 'b', name: 'Basic pay', amount: '700.00' }, { componentId: 'h', name: 'House rent', amount: '-100.00' }] }, 'Overpaid in November 2026, ₹600 was open: Basic pay ₹700, House rent -₹100. Nothing is open any more'],
  ['unused leave after months without work', { of: 'LEAVE', days: '5', pay: '18000.00', worked: '24', from: null, to: null }, '5 days of unused leave: ₹18,000 of the last month with work ÷ 24 days worked × 5'],
  ['unused leave', { of: 'LEAVE', days: '5', pay: '54000.00', worked: '77', from: '2026-09', to: '2026-11' }, '5 days of unused leave: ₹54,000 of September to November 2026 ÷ 77 days worked × 5'],
  ['a deduction of the pay', null, 'In full, as set in the pay'],
];

describe('what a line comes from', () => {
  it.each(LINES)('%s', (_, detail, text) => {
    expect(lineText({ source: 'PAY', reason: null, detail })).toBe(text);
  });

  it('something typed says why', () => {
    expect(lineText({ source: 'INPUT', reason: 'Festival bonus', detail: null })).toBe('Typed: Festival bonus');
    expect(lineText({ source: 'INPUT', reason: 'Broken till', detail: { of: 'CUT', asked: '100.00', left: '20.00', percent: 50 } })).toBe('₹100 is due. ₹20 did not fit into 50% of the pay and is still open. Typed: Broken till');
    expect(lineText({ source: 'RULE', reason: null, detail: null, kind: 'WELFARE_FUND' })).toBe('Once a year, with the pay of this month');
  });

  it('missed PF says who pays the share of the employee', () => {
    const missed = { of: 'PF_MISSED', month: '2027-01', wages: '18000.00', employee: '2160.00', pension: '1499.00', employer: '661.00', insurance: '90.00' } as const;
    const textOf = (detail: LineDetail) => lineText({ source: 'INPUT', reason: 'Forgotten', detail });
    expect(textOf({ ...missed, paidBy: 'COMPANY', consent: null })).toBe('₹2,160 for January 2027, paid by the company. Typed: Forgotten');
    expect(textOf({ ...missed, paidBy: 'EMPLOYEE', consent: 'PF/12' })).toBe('₹2,160 for January 2027, paid by the employee with the consent PF/12. Typed: Forgotten');
  });

  it('says below it how it counts, but not for an earlier month', () => {
    const line: PayslipLine = { id: 'l1', name: 'Basic pay', type: 'EARNING', amount: '22000.00', kind: 'BASIC', source: 'PAY', reason: null, detail: month(), wageGroup: 'FULL' };
    expect(noteOfLine(line)).toBe('₹22,000 for 30 of 30 days · counts in full');
    expect(noteOfLine({ ...line, source: 'ARREARS', month: '2026-10', detail: null })).toBe('In full, as set in the pay');
    expect(noteOfLine({ ...line, type: 'DEDUCTION', wageGroup: null, detail: null })).toBe('In full, as set in the pay');
  });
});

describe('an earlier month', () => {
  const arrears = { of: 'ARREARS', should: '20000.00', paid: '18000.00', givenUp: '0.00', counts: '2000.00', parts: [{ componentId: 'b', name: 'Basic pay', amount: '2000.00' }], withOwners: false } as const;
  const textOf = (more: object = {}) => lineText({ source: 'ARREARS', reason: null, month: '2026-11', detail: { ...arrears, ...more } as LineDetail });

  it('that was paid too little says what was due, and by which part', () => {
    expect(textOf()).toBe('Too little was paid for November 2026, ₹18,000 in place of ₹20,000: Basic pay ₹2,000');
    expect(textOf({ givenUp: '600.00' })).toBe('Too little was paid for November 2026, ₹18,000 in place of ₹20,000: Basic pay ₹2,000. Less ₹600, which was given up');
  });

  it('says no amounts to whoever is not told them', () => {
    expect(textOf({ should: null, paid: null, withOwners: true })).toBe('Too little was paid for November 2026: Basic pay ₹2,000');
  });

  it('a cut that did not fit whole says so', () => {
    expect(lineText({ source: 'OWED', reason: null, amount: '1200.00', detail: { of: 'ADVANCE', givenOn: '2026-12-03', open: '4000.00', asked: '2000.00', left: '2800.00' } }))
      .toBe('Of 3 Dec 2026, ₹4,000 was open. ₹2,000 was planned and did not fit whole. ₹2,800 is still open');
  });
});

it('what counts for PF and ESI is the pay in full, and of the allowances what is above their share of both', () => {
  expect(countedText({ full: '18000.00', allowance: '0.00', percent: 50, above: '0.00', counted: '18000.00' })).toBe('₹18,000 count.');
  expect(countedText({ full: '13066.67', allowance: '7466.67', percent: 50, above: '0.00', counted: '13066.67' })).toBe('₹13,066.67 in full, and ₹7,466.67 in allowances. That is not more than 50% of both, so ₹13,066.67 count.');
  expect(countedText({ full: '20000.00', allowance: '40000.00', percent: 50, above: '10000.00', counted: '30000.00' })).toBe('₹20,000 in full, and ₹40,000 in allowances. ₹10,000 of these are above 50% of both, so ₹30,000 count.');
});

it.each<[string, string | null | undefined, string]>([
  ['9000.00', '16200.00', '₹7,200 less'], ['15160.00', '9000.00', '₹6,160 more'], ['0.30', '0.10', '₹0.20 more'], ['9500.00', '9500.00', 'None'], ['9000.00', null, '—'], ['9000.00', undefined, '—'],
])('%s after %s is %s', (now, before, text) => {
  expect(netChangeText(now, before)).toBe(text);
});

it('says the days and hours of a month', () => {
  expect(daysText({ month: 31, employed: 31, unpaid: '0', hours: null })).toBe('31 of 31 days');
  expect(daysText({ month: 31, employed: 13, unpaid: '1', hours: null })).toBe('13 of 31 days, 1 unpaid day');
  expect(daysText({ month: 30, employed: 30, unpaid: '0.0', hours: '176' })).toBe('30 of 30 days, 176 hours');
  expect([numberText('HOLIDAYS_WORKED', '1'), numberText('HOLIDAYS_WORKED', '2'), numberText('FREE_DAYS', '0.5')]).toEqual(['1 holiday worked', '2 holidays worked', '0.5 free days']);
});

it('names of what the company pays only what there is', () => {
  const paid: CompanyPart & { pfAdmin: string } = { pf: '3000.00', pension: '4000.00', insurance: '0.00', pfAdmin: '500.00', esi: '0', missedPf: '0.00', total: '7500.00' };
  expect(companyRows(paid)).toEqual([{ label: 'PF', amount: '3000.00' }, { label: 'Pension', amount: '4000.00' }, { label: 'Admin charge', amount: '500.00' }, { label: 'Together', amount: '7500.00', isTotal: true }]);
  expect(companyRows({ ...paid, pf: '0.00', pension: '0.00', pfAdmin: '0.00', total: '0.00' })).toEqual([]);
});
