import { describe, expect, it } from 'vitest';
import type { FullPayslipLine, LineDetail } from '@/hooks/use-payroll';
import { extrasText, helpText, numberText } from './input-text';
import { countedText, daysText, lineText, netChangeText } from './line-text';

const november = { from: '2026-11-01', to: '2026-11-30' };
const all = (amount: string) => [{ ...november, amount }];
const month = (more: object = {}): LineDetail => ({ of: 'MONTH', amounts: all('22000.00'), monthDays: 30, employed: november, unpaidDays: '0', reduced: true, ...more });
const hours = (more: object = {}): LineDetail => ({ of: 'HOURS', amounts: all('90.00'), employed: november, hours: '176', freeDays: '0', freeDayHours: 8, rate: '90.00', ...more });
const extra = (more: object = {}): LineDetail => ({ of: 'EXTRA', pay: '18000.00', rate: '0.00', hours: '208', extraHours: '2', ...more });
const inTwo = (first: string, second: string) => [{ from: '2026-11-01', to: '2026-11-15', amount: first }, { from: '2026-11-16', to: '2026-11-30', amount: second }];

const LINES: [string, LineDetail | null, string][] = [
  ['a whole month', month(), '₹22,000 for 30 of 30 days'],
  ['unpaid days', month({ unpaidDays: '2' }), '₹22,000 for 30 of 30 days, less 2 unpaid days'],
  ['a closed month', month({ closed: { divisor: 30, cutMinutes: 0, isCapped: false, isAbsent: false } }), '₹22,000 for 30 of 30 days'],
  ['minutes that a closed month does not pay', month({ unpaidDays: '2', closed: { divisor: 25, cutMinutes: 45, isCapped: false, isAbsent: false } }), '₹22,000 for 30 of 30 days, divided by 25 days without the weekly days off, less 45 minutes that are not paid'],
  ['a closed month in which nobody came', month({ unpaidDays: '30', closed: { divisor: 30, cutMinutes: 12000, isCapped: false, isAbsent: true } }), '₹22,000 for 30 of 30 days. Absent on every working day, so only the time that was worked is paid'],
  ['a day off of the month before', { of: 'DAY_OFF', date: '2026-10-31', hours: '8', rate: '90.00' }, 'Weekly day off on 31 October 2026, whose week ended in this month: 8 hours at ₹90'],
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
  ['a deduction that did not fit', { of: 'CUT', asked: '8000.00', left: '1295.00', percent: 50 }, '₹8,000 is due. ₹1,295 did not fit into 50% of the pay and is still open.'],
  ['what an earlier month left', { of: 'OWED', month: '2026-11', open: '1295.00', left: '0.00' }, '₹1,295 left from November 2026'],
  ['what an earlier month left, and still does not fit', { of: 'OWED', month: '2026-11', open: '1295.00', left: '295.00' }, '₹1,295 left from November 2026. ₹295 did not fit and is still open.'],
  ['PF of which another run took a part', { of: 'PF', percent: 12, wages: '18000.00', on: 'WAGES', before: '300.00' }, '12% of ₹18,000, less ₹300 taken with another run'],
  ['PF of which no other run took anything', { of: 'PF', percent: 12, wages: '18000.00', on: 'WAGES', before: '0.00' }, '12% of ₹18,000'],
  ['PF whose wages are not told', { of: 'PF', percent: 12, wages: null, on: 'WAGES', before: null }, '12% of the wages that count'],
  ['ESI whose wages are not told', { of: 'ESI', percent: 0.75, wages: null, before: null }, '0.75% of the wages that count, rounded up to the next rupee'],
  ['an advance', { of: 'ADVANCE', givenOn: '2026-12-03', open: '4000.00', asked: '2000.00', left: '2000.00' }, 'Of 3 Dec 2026, ₹4,000 was open. ₹2,000 is still open'],
  ['the last of an advance', { of: 'ADVANCE', givenOn: '2026-12-03', open: '2000.00', asked: '2000.00', left: '0.00' }, 'Of 3 Dec 2026, ₹2,000 was open. Nothing is open any more'],
  ['pay that was too much', { of: 'OVERPAID', month: '2026-11', open: '600.00', left: '0.00', found: true, parts: [{ componentId: 'b', name: 'Basic pay', amount: '700.00' }, { componentId: 'h', name: 'House rent', amount: '-100.00' }] }, 'Overpaid in November 2026, ₹600 was open: Basic pay ₹700, House rent -₹100. Nothing is open any more'],
  ['a deduction that this run does not take', { of: 'CUT', asked: '100.00', left: '100.00', percent: null }, '₹100 is due. This run does not take it, so it is still open.'],
  ['unused leave after months without work', { of: 'LEAVE', days: '5', pay: '18000.00', worked: '24', from: null, to: null }, '5 days of unused leave: ₹18,000 of the last month with work ÷ 24 days worked × 5'],
  ['unused leave', { of: 'LEAVE', days: '5', pay: '54000.00', worked: '77', from: '2026-09', to: '2026-11' }, '5 days of unused leave: ₹54,000 of September to November 2026 ÷ 77 days worked × 5'],
  ['a deduction of the pay', null, 'In full, as set in the pay'],
];

describe('what a line comes from', () => {
  it.each(LINES)('%s', (_, detail, text) => {
    expect(lineText({ source: 'PAY', reason: null, detail })).toBe(text);
  });

  it('something typed says why', () => {
    expect(lineText({ source: 'INPUT', reason: 'Festival bonus', detail: null } satisfies Pick<FullPayslipLine, 'source' | 'reason' | 'detail'>)).toBe('Typed: Festival bonus');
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

describe('missed PF', () => {
  const missed = { of: 'PF_MISSED', month: '2027-01', wages: '18000.00', employee: '2160.00', pension: '1499.00', employer: '661.00', insurance: '90.00' } as const;

  it('says who pays the share of the employee', () => {
    const textOf = (detail: LineDetail) => lineText({ source: 'INPUT', reason: 'Forgotten', detail });
    expect(textOf({ ...missed, paidBy: 'COMPANY', consent: null })).toBe('₹2,160 for January 2027, paid by the company. Typed: Forgotten');
    expect(textOf({ ...missed, paidBy: 'EMPLOYEE', consent: 'PF/12' })).toBe('₹2,160 for January 2027, paid by the employee with the consent PF/12. Typed: Forgotten');
  });
});

describe('what counts for PF and ESI', () => {
  it('is the pay in full, and of the allowances what is above their share of both', () => {
    expect(countedText({ full: '18000.00', allowance: '0.00', percent: 50, above: '0.00', counted: '18000.00' })).toBe('₹18,000 count.');
    expect(countedText({ full: '13066.67', allowance: '7466.67', percent: 50, above: '0.00', counted: '13066.67' })).toBe('₹13,066.67 in full, and ₹7,466.67 in allowances. That is not more than 50% of both, so ₹13,066.67 count.');
    expect(countedText({ full: '20000.00', allowance: '40000.00', percent: 50, above: '10000.00', counted: '30000.00' })).toBe('₹20,000 in full, and ₹40,000 in allowances. ₹10,000 of these are above 50% of both, so ₹30,000 count.');
  });
});

describe('what to type', () => {
  const PER_MONTH = ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED'] as const;
  const PER_HOUR = ['HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'] as const;
  const help = (kind: Parameters<typeof helpText>[0], takes: readonly Parameters<typeof helpText>[0][], withoutExtras: { from: string; to: string }[] = []) => helpText(kind, { takes: [...takes], withoutExtras }, '2027-01');

  it('hours are explained by how somebody is paid', () => {
    expect(help('HOURS', PER_MONTH)).toBe('Only needed with extra hours. The hours really worked, without extra hours, leave and permission: the pay of the month is divided by them. Leave out the first 8 hours of a day under Holidays worked.');
    expect(help('HOURS', PER_HOUR)).toBe('Hours worked and paid permission, without extra hours. Type 0 when there were none. Leave out the first 8 hours of a day under Holidays worked.');
    // A manager who is paid by the hour has neither extra hours nor holidays worked.
    expect(help('HOURS', ['HOURS'])).toBe('Hours worked and paid permission. Type 0 when there were none.');
    expect(help('HOLIDAYS_WORKED', PER_MONTH)).not.toContain('Counts as 8 hours');
    expect(help('HOLIDAYS_WORKED', PER_HOUR)).toContain('Counts as 8 hours');
  });

  it('a number that does not count any more can only go', () => {
    expect(help('FREE_DAYS', PER_MONTH)).toBe('This does not count for this person any more. Empty the field to take it out.');
  });

  it('says on which days the extras count', () => {
    expect(extrasText({ withoutExtras: [] }, '2027-01')).toBe('');
    expect(extrasText({ withoutExtras: [{ from: '2027-01-28', to: '2027-01-31' }] }, '2027-01')).toBe('Only for the days before 28 January 2027.');
    expect(extrasText({ withoutExtras: [{ from: '2027-01-01', to: '2027-01-27' }] }, '2027-01')).toBe('Only for the days from 28 January 2027 on.');
    expect(extrasText({ withoutExtras: [{ from: '2027-01-05', to: '2027-01-10' }] }, '2027-01')).toBe('Not for 5 to 10 Jan.');
    expect(extrasText({ withoutExtras: [{ from: '2027-01-01', to: '2027-01-04' }, { from: '2027-01-31', to: '2027-01-31' }] }, '2027-01')).toBe('Not for 1 to 4 Jan and 31 Jan.');
    const manager = [{ from: '2027-01-28', to: '2027-01-31' }];
    for (const kind of ['EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'] as const) expect(help(kind, PER_HOUR, manager)).toMatch(/^Only for the days before 28 January 2027\. /);
    expect(help('HOURS', PER_HOUR, manager)).not.toContain('Only for the days');
  });

  it('counts one and many', () => {
    expect([numberText('HOLIDAYS_WORKED', '1'), numberText('HOLIDAYS_WORKED', '2'), numberText('FREE_DAYS', '0.5')]).toEqual(['1 holiday worked', '2 holidays worked', '0.5 free days']);
  });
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
});
