import type { PayDay } from '../../attendance/pay-day';
import { formatDay, parseDay } from '../pay-lines';
import { pricedLines } from '../pay-amounts';
import { entry } from '../pay-entries.testing';
import { type AttendanceRules, type ClosedDays, closedMonthPay, closedSums, divisorOf } from './closed-month';
import { type LineDetail, partPays, type Span } from './month-lines';
import { amountOf, COMPANY, december, january, jobFrom, november, numberOf, PARTS, personWith } from './month.testing';
import { closedOf, type MonthCompany, type MonthPerson, personMonth } from './person-month';

const HOURLY = { payType: 'HOURLY' } as const;
const MONTH_DAYS: AttendanceRules = { oneDayPay: 'MONTH_DAYS', cutsLate: false, followsOne: false };
const WORKING_DAYS: AttendanceRules = { ...MONTH_DAYS, oneDayPay: 'WORKING_DAYS' };
const HALF = { due: 240, unpaid: 0, overLimit: 0, missed: 0, permission: 0, normal: 240 };

/** 8 hours of work on every day but Sunday. */
function dayOn(date: string, more: Partial<PayDay> = {}): PayDay {
  const isOff = parseDay(date).getUTCDay() === 0;
  return {
    date, employed: true, kind: isOff ? 'OFF' : 'SHIFT', holidayKind: null, unpaidHalves: 0, absentHalves: 0, unpaidHalfMinutes: 0, overLimitMinutes: 0, missedMinutes: 0,
    dueMinutes: 480, leave: false, paidLeaveHalves: 0, leaveKind: null, permissionMinutes: 0, normalMinutes: isOff ? 0 : 480, extraMinutes: 0, weekMinutes: 0, holidayHalves: 0,
    shopId: 's1', halves: [HALF, HALF], ...more,
  };
}
const ABSENT = { unpaidHalves: 2, absentHalves: 2, unpaidHalfMinutes: 480, normalMinutes: 0 } as const;
const UNPAID_LEAVE = { ...ABSENT, absentHalves: 0 } as const;
type Others = Record<string, Partial<PayDay>>;
function daysFrom(first: string, last: string, others: Others = {}): PayDay[] {
  const days: PayDay[] = [];
  for (let at = parseDay(first); at <= parseDay(last); at = new Date(at.getTime() + 24 * 3600_000)) days.push(dayOn(formatDay(at), others[formatDay(at)]));
  return days;
}
const NOVEMBER: Span = { first: november.start, last: november.end };
const closed = (days: PayDay[], more: Partial<ClosedDays> = {}): ClosedDays => ({ days, joined: parseDay('2024-03-04'), left: null, esiPays: false, withoutExtras: () => false, ...more });
type Entries = Parameters<typeof pricedLines>[0];
const pay = (entries: Entries, days: ClosedDays, rules = MONTH_DAYS, employed = NOVEMBER, month = november) =>
  closedMonthPay(partPays(pricedLines(entries), PARTS, employed), days, employed, month, rules);
/** Name and amount of each line. */
const amounts = (...of: Parameters<typeof pay>) => pay(...of).map(({ name, amount }) => `${name} ${amount.toFixed(2)}`);
const detail = <K extends LineDetail['of']>(of: K, ...rest: Parameters<typeof pay>) => pay(...rest).map((line) => line.detail).find((one) => one?.of === of) as Extract<LineDetail, { of: K }>;
const inNovember = (others: Others = {}) => closed(daysFrom('2026-11-01', '2026-11-30', others));
const basic = (amount: number, from = '2026-01-01') => entry('basic', amount, from);

describe('pay per month', () => {
  const two = inNovember({ '2026-11-10': ABSENT, '2026-11-11': ABSENT });

  it('is the whole pay when nothing was missed', () => {
    expect([amounts([basic(22_000)], inNovember()), amounts([basic(22_000)], inNovember(), WORKING_DAYS)]).toEqual([['Basic pay 22000.00'], ['Basic pay 22000.00']]);
  });

  it('loses an unpaid day by all days of the month, or by its working days', () => {
    expect([amounts([basic(22_000)], two), amounts([basic(22_000)], two, WORKING_DAYS)]).toEqual([['Basic pay 20533.33'], ['Basic pay 20240.00']]);
    expect(detail('MONTH', [basic(22_000)], two, WORKING_DAYS)).toMatchObject({ unpaidDays: '2', closed: { divisor: 25, cutMinutes: 960, isCapped: false, isAbsent: false } });
  });

  it('loses an unpaid day at the pay of that day', () => {
    expect(amounts([basic(18_000), basic(21_000, '2026-11-16')], inNovember({ '2026-11-20': ABSENT }))).toEqual(['Basic pay 18800.00']);
  });

  it('loses half days, and only the part of a half that was not worked', () => {
    const others = { '2026-12-08': ABSENT, '2026-12-09': { unpaidHalves: 1, unpaidHalfMinutes: 240 } } as const;
    expect(amounts([basic(18_600)], closed(daysFrom('2026-12-01', '2026-12-31', others)), MONTH_DAYS, { first: december.start, last: december.end }, december)).toEqual(['Basic pay 17700.00']);
    expect(amounts([basic(18_000)], inNovember({ '2026-11-10': { unpaidHalves: 1, unpaidHalfMinutes: 120 } }))).toEqual(['Basic pay 17850.00']);
  });

  it('loses no more than the share of the time that was missed', () => {
    const saturdays = Object.fromEntries(['07', '14', '21', '28'].map((day) => [`2026-11-${day}`, { dueMinutes: 240, normalMinutes: 240 }]));
    const days = inNovember({ ...saturdays, '2026-11-14': { ...ABSENT, dueMinutes: 240, unpaidHalfMinutes: 240 } });
    expect(amounts([basic(18_000)], days)).toEqual(['Basic pay 17608.70']);
    expect(detail('MONTH', [basic(18_000)], days).closed).toMatchObject({ cutMinutes: 240, isCapped: true });
  });

  it('loses late minutes only where the company cuts them, and permission above the limit always', () => {
    const late = inNovember({ '2026-11-10': { missedMinutes: 40 } });
    expect([amounts([basic(18_000)], late), amounts([basic(18_000)], late, { ...MONTH_DAYS, cutsLate: true })]).toEqual([['Basic pay 18000.00'], ['Basic pay 17950.00']]);
    expect(amounts([basic(18_000)], inNovember({ '2026-11-10': { overLimitMinutes: 40 } }))).toEqual(['Basic pay 17950.00']);
  });

  it('is not cut for a holiday to which somebody came late', () => {
    const holiday = inNovember({ '2026-11-10': { kind: 'HOLIDAY', holidayKind: 'FESTIVAL', missedMinutes: 40 } });
    expect(amounts([basic(18_000)], holiday, { ...MONTH_DAYS, cutsLate: true })).toEqual(['Basic pay 18000.00']);
  });

  it('counts from the day somebody joins', () => {
    const joined = parseDay('2026-11-18');
    const days = closed(daysFrom('2026-11-18', '2026-11-30'), { joined });
    expect(amounts([basic(18_000)], days, MONTH_DAYS, { first: joined, last: november.end })).toEqual(['Basic pay 7800.00']);
    // The Sundays before are days off like the ones after: 11 of 25.
    expect(amounts([basic(18_000)], days, WORKING_DAYS, { first: joined, last: november.end })).toEqual(['Basic pay 7920.00']);
  });

  it('is nothing for somebody who was absent on every working day, and the days off after a month of agreed leave', () => {
    const every = (more: Partial<PayDay>) => closed(daysFrom('2026-11-01', '2026-11-30').map((day) => (day.kind === 'SHIFT' ? { ...day, ...more } : day)));
    const parts = [basic(18_000), entry('phone', 2_000, '2026-01-01')];
    expect(amounts(parts, every(ABSENT)).every((line) => line.endsWith(' 0.00'))).toBe(true);
    expect(detail('MONTH', parts, every(ABSENT))).toMatchObject({ unpaidDays: '30', closed: { isAbsent: true } });
    // Five Sundays of 30 days.
    expect(amounts([basic(18_000)], every(UNPAID_LEAVE))).toEqual(['Basic pay 3000.00']);
  });

  it('is cut for maternity leave only when ESI pays it', () => {
    const days = daysFrom('2026-11-01', '2026-11-30', { '2026-11-10': { leave: true, paidLeaveHalves: 2, leaveKind: 'MATERNITY', normalMinutes: 0 } });
    expect([amounts([basic(18_000)], closed(days)), amounts([basic(18_000)], closed(days, { esiPays: true }))]).toEqual([['Basic pay 18000.00'], ['Basic pay 17400.00']]);
  });

  it('pays a day more for work on a holiday', () => {
    const days = inNovember({ '2026-11-10': { kind: 'HOLIDAY', holidayKind: 'FESTIVAL', holidayHalves: 2, normalMinutes: 0 } });
    expect(amounts([basic(18_000)], days)).toEqual(['Basic pay 18000.00', 'Work on a holiday 600.00']);
  });

  it('pays extra time at twice the pay of a normal hour', () => {
    // 24 days of 8 hours and one of 16: 208 hours.
    const days = inNovember({ '2026-11-10': { normalMinutes: 960, extraMinutes: 120 } });
    expect(amounts([basic(18_000)], days)).toEqual(['Basic pay 18000.00', 'Extra time 346.15']);
    expect(detail('EXTRA', [basic(18_000)], days)).toMatchObject({ hours: '208', extraHours: '2', closed: true });
  });
});

describe('pay per hour', () => {
  const rate = (amount = 90) => [entry('basic', amount, '2026-01-01', HOURLY)];
  const oneDay = (date: string, more: Partial<PayDay>, month = november) => amounts(rate(), closed([dayOn(date, more)]), MONTH_DAYS, { first: parseDay(date), last: parseDay(date) }, month);

  it('pays the hours, and twice the rate only for extra time that HR confirmed', () => {
    expect(oneDay('2026-11-10', { normalMinutes: 480, extraMinutes: 120 })).toEqual(['Basic pay 720.00', 'Extra time 360.00']);
    expect(oneDay('2026-11-10', { normalMinutes: 540, extraMinutes: 60 })).toEqual(['Basic pay 810.00', 'Extra time 180.00']);
  });

  it('pays a holiday, and once more for work on it', () => {
    expect(oneDay('2027-01-26', { kind: 'HOLIDAY', holidayKind: 'NATIONAL', holidayHalves: 2, normalMinutes: 0 }, january)).toEqual(['Basic pay 720.00', 'Work on a holiday 720.00']);
  });

  it('pays a festival holiday only after 30 days here', () => {
    const festival = (joined: string) => {
      const day = dayOn('2026-11-30', { kind: 'HOLIDAY', holidayKind: 'FESTIVAL', normalMinutes: 0 });
      return amounts(rate(), closed([day], { joined: parseDay(joined) }), MONTH_DAYS, { first: november.end, last: november.end });
    };
    expect([festival('2026-10-31'), festival('2026-11-01')]).toEqual([['Basic pay 720.00'], ['Basic pay 0.00']]);
  });

  it('pays permission and paid leave, of a day at most 8 hours', () => {
    expect(oneDay('2026-11-10', { normalMinutes: 420, permissionMinutes: 60 })).toEqual(['Basic pay 720.00']);
    expect(oneDay('2026-11-10', { normalMinutes: 240, leave: true, paidLeaveHalves: 1, leaveKind: 'CASUAL' })).toEqual(['Basic pay 720.00']);
    expect(oneDay('2026-11-10', { dueMinutes: 600, normalMinutes: 0, leave: true, paidLeaveHalves: 2, leaveKind: 'CASUAL' })).toEqual(['Basic pay 720.00']);
  });

  it('pays the day off of a full week, in the month in which the week ends', () => {
    // 25 days of work and the Sundays of four weeks. The one on the 29th waits for its Saturday.
    expect(amounts(rate(), inNovember())).toEqual(['Basic pay 20880.00']);
    // The absent day costs itself and the Sunday of its week.
    expect(amounts(rate(), inNovember({ '2026-11-10': ABSENT }))).toEqual(['Basic pay 19440.00']);
    const inDecember = (followsOne: boolean) => amounts(rate(), closed(daysFrom('2026-11-26', '2026-12-31')), { ...MONTH_DAYS, followsOne }, { first: december.start, last: december.end }, december);
    // 27 days of work and the Sundays 6, 13 and 20; the 27th waits, and the 29th of November came along.
    expect([inDecember(true), inDecember(false)]).toEqual([['Basic pay 22320.00'], ['Basic pay 21600.00']]);
  });

  it('pays whoever leaves the day off of the last week at once', () => {
    const last = parseDay('2026-11-30');
    expect(amounts(rate(), { ...inNovember(), left: last })).toEqual(['Basic pay 21600.00']);
  });

  it('pays managers and people who travel no free days', () => {
    expect(amounts(rate(), { ...inNovember(), withoutExtras: () => true })).toEqual(['Basic pay 18000.00']);
  });

  it('can begin in the middle of a month', () => {
    // 15 of 30 days per month. From the 16th on 13 days of work and the Sunday on the 22nd, per hour.
    const lines = pay([entry('basic', 18_000, '2026-01-01', { ends: ['2026-11-15', '2026-11-15'] }), entry('house', 90, '2026-11-16', HOURLY)], inNovember());
    expect(lines.map(({ amount }) => amount.toFixed(2))).toEqual(['9000.00', '10080.00']);
  });
});

it('a day outside the time here is a day off when the nearest one like it was', () => {
  const half = daysFrom('2026-11-16', '2026-11-30');
  expect([divisorOf(half, november, 'WORKING_DAYS'), divisorOf(half, november, 'MONTH_DAYS')]).toEqual([25, 30]);
  const mondays = half.map((day) => ({ ...day, kind: parseDay(day.date).getUTCDay() === 1 ? 'OFF' as const : 'SHIFT' as const }));
  // Mondays 2, 9, 16, 23 and 30.
  expect(divisorOf(mondays, november, 'WORKING_DAYS')).toBe(25);
  // The 30th is a Monday, so nothing is known of Sundays: they are off, but not the 30th itself.
  expect(divisorOf([dayOn('2026-11-30')], november, 'WORKING_DAYS')).toBe(25);
});

it('the sums for the page', () => {
  const days = inNovember({ '2026-11-10': ABSENT, '2026-11-11': { overLimitMinutes: 30, permissionMinutes: 60, missedMinutes: 15, extraMinutes: 45 }, '2026-11-12': { kind: 'HOLIDAY', holidayHalves: 2, normalMinutes: 0 } });
  expect(closedSums(days, NOVEMBER, { cutsLate: false })).toEqual({ unpaidDays: 1, missedMinutes: 510, normalMinutes: 11_040, permissionMinutes: 60, extraMinutes: 45, holidaysWorked: 1, isAbsent: false });
  expect(closedSums(days, NOVEMBER, { cutsLate: true }).missedMinutes).toBe(525);
});

describe('a person', () => {
  const company: MonthCompany = { ...COMPANY, attendance: MONTH_DAYS };
  const person = (closedDays: PayDay[], more: Partial<MonthPerson> = {}, inputs: MonthPerson['inputs'] = []) => personWith([basic(18_000)], inputs, { closedDays, ...more });
  const whole = daysFrom('2026-11-01', '2026-11-30');
  const problemOf = (one: MonthPerson) => { const result = personMonth(one, company, november); return result && 'problem' in result ? result.problem : null; };

  it('gets no payslip before every day is closed', () => {
    expect(problemOf(person([]))).toEqual({ code: 'NOT_LOCKED', text: 'November 2026 is not closed yet for Asha Rao. The days come from there.', link: '/hr/month-close?month=2026-11' });
    expect(problemOf(person(whole.slice(1)))).toMatchObject({ code: 'NOT_LOCKED', text: '1 of 30 days of Asha Rao in November 2026 are not closed yet. Close them with "Close one person".' });
    expect(problemOf(person(whole))).toBeNull();
    // Days after the last working day are not asked for.
    expect(problemOf(person(whole.slice(0, 10), { exitDate: parseDay('2026-11-10') }))).toBeNull();
  });

  it('has nothing typed beside its days, but earnings and deductions', () => {
    expect(problemOf(person(whole, {}, [numberOf('UNPAID_DAYS', 1)]))).toMatchObject({ code: 'INPUT_DOES_NOT_FIT', text: expect.stringContaining('the days of November 2026 come from attendance') });
    expect(problemOf(person(whole, {}, [amountOf('EARNING', 500, 'bonus')]))).toBeNull();
  });

  it('with extra time needs a normal hour for its rate', () => {
    const none = whole.map((day) => ({ ...day, normalMinutes: 0, extraMinutes: day.date === '2026-11-10' ? 60 : 0 }));
    expect(problemOf(person(none))?.code).toBe('HOURS_MISSING');
  });

  it('on maternity leave waits for the answer who pays, and for another one after 12 months', () => {
    const days = daysFrom('2026-11-01', '2026-11-30', { '2026-11-10': { leave: true, paidLeaveHalves: 2, leaveKind: 'MATERNITY', normalMinutes: 0 } });
    const said = (saidOn: string) => ({ maternity: { paidBy: 'ESI' as const, saidOn: parseDay(saidOn) } });
    expect([problemOf(person(days))?.code, problemOf(person(days, said('2025-10-31')))?.code, problemOf(person(days, said('2025-11-01')))]).toEqual(['MATERNITY_NOT_DECIDED', 'MATERNITY_NOT_DECIDED', null]);
    const others = personMonth(person(days), company, november, false);
    expect(others && 'problem' in others && others.problem.code).not.toBe('MATERNITY_NOT_DECIDED');
  });

  it('may change from pay per month to pay per hour on any day', () => {
    const changed = personWith([entry('basic', 18_000, '2026-01-01', { ends: ['2026-11-15', '2026-11-15'] }), entry('house', 90, '2026-11-16', HOURLY)], [], { closedDays: whole, payType: 'HOURLY' });
    expect(problemOf(changed)).toBeNull();
  });

  it('without extras is known by the day', () => {
    const { withoutExtras } = closedOf(person(whole, { jobLines: [jobFrom(null, null), jobFrom('2026-11-16', 'MANAGER')] }), november);
    expect([withoutExtras('2026-11-15'), withoutExtras('2026-11-16')]).toEqual([false, true]);
  });
});
