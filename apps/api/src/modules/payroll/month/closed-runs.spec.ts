import type { ClosedDay } from '../../hr-months/pay-days';
import { entry } from '../pay-entries.testing';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { numberOf } from './month.testing';
import type { DaysBefore, MonthDays } from './person-month';
import { linesOf, netsOf, Runs } from './run.testing';

/** Runs of several months whose days come from attendance. Nobody is in PF or ESI. The first month is November 2026. */
const HALF = { due: 240, unpaid: 0, overLimit: 0, missed: 0, permission: 0, normal: 240 };
const ABSENT = { unpaidHalves: 2, absentHalves: 2, unpaidHalfMinutes: 480, normalMinutes: 0 } as const;

/** 8 hours of work on every day but Sunday. */
function closedDays(first: string, last: string, absent: string[] = []): ClosedDay[] {
  const days: ClosedDay[] = [];
  for (let at = parseDay(first); at <= parseDay(last); at = new Date(at.getTime() + 24 * 3600_000)) {
    const [date, isOff] = [formatDay(at), at.getUTCDay() === 0];
    days.push({
      date, employed: true, kind: isOff ? 'OFF' : 'SHIFT', holidayKind: null, unpaidHalves: 0, absentHalves: 0, unpaidHalfMinutes: 0, overLimitMinutes: 0, missedMinutes: 0, dueMinutes: 480, leave: false,
      paidLeaveHalves: 0, leaveKind: null, permissionMinutes: 0, normalMinutes: isOff ? 0 : 480, extraMinutes: 0, weekMinutes: 0, holidayHalves: 0, shopId: 's1', halves: [HALF, HALF], ...(absent.includes(date) && ABSENT),
    });
  }
  return days;
}
const fromAttendance = (daysBefore: DaysBefore, oneDayPay: 'MONTH_DAYS' | 'WORKING_DAYS' = 'MONTH_DAYS'): MonthDays => ({ attendance: { oneDayPay, cutsLate: false }, daysBefore });
const companyWith = (months: Record<string, MonthDays>) => ({ pfSince: null, esiSince: null, days: new Map(Object.entries(months).map(([month, days]) => [monthStart(month).getTime(), days])) });
const ALL = { '2026-11': fromAttendance(null), '2026-12': fromAttendance('ATTENDANCE'), '2027-01': fromAttendance('ATTENDANCE') };
const [basic, hourly] = [entry('basic', 18_000, '2026-01-01'), entry('basic', 90, '2026-01-01', { payType: 'HOURLY' })];
const nets = (result: ReturnType<Runs['calculate']>) => (result && 'slips' in result ? netsOf(result.slips) : result);

it('a paid day that is changed later is settled by the next run, and by no other', () => {
  const runs = new Runs({ entries: [basic], more: { closedDays: closedDays('2026-11-01', '2027-01-31') }, company: companyWith(ALL) });
  runs.finish('2026-11', '2026-12-03');
  runs.more = { closedDays: closedDays('2026-11-01', '2027-01-31', ['2026-11-10']) };
  // 18,000 ÷ 30 for the day.
  expect(nets(runs.calculate('2026-12'))).toEqual(['2026-12 17400.00']);
  runs.finish('2026-12', '2027-01-03');
  expect(nets(runs.calculate('2027-01'))).toEqual(['2027-01 18000.00']);
  // Taken back, the day is paid again, once.
  runs.more = { closedDays: closedDays('2026-11-01', '2027-01-31') };
  expect(nets(runs.calculate('2027-01'))).toEqual(['2027-01 18600.00']);
});

it('a month that is paid late takes its own closed days, beside a month whose days are typed', () => {
  const runs = new Runs({ entries: [basic], more: { closedDays: closedDays('2026-11-01', '2026-11-30', ['2026-11-10']) }, company: companyWith({ '2026-11': fromAttendance(null) }) });
  runs.finished.push({ id: 'november', month: monthStart('2026-11'), ownerOnly: false });
  expect(nets(runs.calculate('2026-12'))).toEqual(['2026-11 17400.00', '2026-12 18000.00']);
});

it('the last pay of a leaver takes the closed days of each of its months', () => {
  const more = { exitDate: parseDay('2026-12-15'), closedDays: closedDays('2026-11-01', '2026-12-15', ['2026-11-10']) };
  const runs = new Runs({ entries: [basic], more, company: companyWith(ALL) });
  // 15 of 31 days of December.
  expect(nets(runs.calculateOther('2026-12', { type: 'LEAVER', lastDay: '2026-12-15', typed: [numberOf('LEAVE_DAYS', 0)] }))).toEqual(['2026-11 17400.00', '2026-12 8709.68']);
});

it('a month waits while one of its days is not closed, also when it is paid late', () => {
  const runs = new Runs({ entries: [basic], more: { closedDays: closedDays('2026-11-02', '2026-12-31') }, company: companyWith(ALL) });
  runs.finished.push({ id: 'november', month: monthStart('2026-11'), ownerOnly: false });
  expect(runs.calculate('2026-12')).toMatchObject({ problem: { code: 'NOT_LOCKED', text: expect.stringMatching(/^November 2026: 1 of 30 days/), link: '/hr/month-close?month=2026-11' } });
});

it('a paid month stays by the way in which it was made, whatever the settings are later', () => {
  const runs = new Runs({ entries: [basic], more: { closedDays: closedDays('2026-11-01', '2026-11-30', ['2026-11-10']) }, company: companyWith({ '2026-11': fromAttendance(null, 'WORKING_DAYS') }) });
  // 18,000 less one of 25 days.
  expect(netsOf(runs.finish('2026-11', '2026-12-03'))).toEqual(['2026-11 17280.00']);
  runs.told.company = companyWith({});
  expect(nets(runs.calculate('2026-12'))).toEqual(['2026-12 18000.00']);
  runs.told.company = companyWith({ '2026-11': fromAttendance(null, 'MONTH_DAYS') });
  expect(nets(runs.calculate('2026-12'))).toEqual(['2026-12 18000.00']);
});

it('a day off that was paid ahead stays paid by its month when the last day is taken back, and is paid by no other', () => {
  const both = closedDays('2026-11-01', '2026-12-31');
  const runs = new Runs({ entries: [hourly], more: { payType: 'HOURLY', closedDays: both, exitDate: parseDay('2026-11-30') }, company: companyWith(ALL) });
  // 25 days of work and all five Sundays.
  expect(linesOf(runs.finish('2026-11', '2026-12-03'))).toEqual(['Basic pay 21600.00']);
  runs.more = { payType: 'HOURLY', closedDays: both, paidAhead: ['2026-11-29'] };
  const result = runs.calculate('2026-12');
  // 27 days of work and the Sundays 6, 13 and 20.
  expect(result && 'slips' in result && linesOf(result.slips)).toEqual(['Basic pay 21600.00']);
});

describe('the last week of a paid month', () => {
  const both = closedDays('2026-11-01', '2026-12-31');
  const LAST = '2026-11-30';
  const perHour = (more: Partial<Runs['more']> = {}) => ({ payType: 'HOURLY' as const, closedDays: both, ...more });
  const paidByHour = (more: Partial<Runs['more']> = {}) => new Runs({ entries: [hourly], more: perHour(more), company: companyWith(ALL) });
  const lastPay = (lastDay: string) => ({ type: 'LEAVER' as const, lastDay, typed: [numberOf('LEAVE_DAYS', 0)] });

  it('is paid by the leaver run when the last day is entered after the payment, and not twice when it goes again', () => {
    const runs = paidByHour();
    // 25 days of work and four Sundays: that of the 29th waits for December.
    expect(netsOf(runs.finish('2026-11', '2026-12-03'))).toEqual(['2026-11 20880.00']);
    runs.more = perHour({ exitDate: parseDay(LAST) });
    expect(linesOf(runs.finishOther('2026-11', '2026-12-04', lastPay(LAST)))).toEqual(['Arrears for November 2026 720.00']);
    runs.more = perHour();
    // 27 days of work, the Sundays 6, 13 and 20, and that of 29 November. The arrears are taken back.
    expect(nets(runs.calculate('2026-12'))).toEqual(['2026-12 21600.00']);
  });

  it('comes with the next monthly run when the payroll ends with the month, and only once', () => {
    const runs = paidByHour();
    runs.finish('2026-11', '2026-12-03');
    runs.more = perHour({ notPaidFrom: parseDay('2026-12-01') });
    expect(linesOf(runs.finish('2026-12', '2027-01-03'))).toEqual(['Arrears for November 2026 720.00']);
    expect(runs.calculate('2027-01')).toBeNull();
  });

  it('comes with a later run when the payroll of the first month is finished without the person', () => {
    const runs = paidByHour();
    runs.finish('2026-11', '2026-12-03');
    runs.finished.push({ id: 'december', month: monthStart('2026-12'), ownerOnly: false });
    runs.more = perHour({ notPaidFrom: parseDay('2026-12-01') });
    expect(linesOf(runs.finish('2027-01', '2027-02-02'))).toEqual(['Arrears for November 2026 720.00']);
    expect(runs.calculate('2027-02')).toBeNull();
  });

  it('comes once from a leaver run beside the later monthly ones, whichever is first', () => {
    const DECEMBERS_END = '2026-12-31';
    const missed = () => {
      const runs = paidByHour();
      runs.finish('2026-11', '2026-12-03');
      runs.finished.push({ id: 'december', month: monthStart('2026-12'), ownerOnly: false });
      runs.more = perHour({ notPaidFrom: parseDay('2026-12-01'), exitDate: parseDay(DECEMBERS_END) });
      return runs;
    };
    const leaverFirst = missed();
    expect(linesOf(leaverFirst.finishOther('2026-12', '2027-01-05', lastPay(DECEMBERS_END)))).toEqual(['Arrears for November 2026 720.00']);
    expect(leaverFirst.calculate('2027-01')).toBeNull();
    const monthlyFirst = missed();
    expect(linesOf(monthlyFirst.finish('2027-01', '2027-02-02'))).toEqual(['Arrears for November 2026 720.00']);
    expect(monthlyFirst.calculateOther('2026-12', lastPay(DECEMBERS_END))).toMatchObject({ slips: [] });
  });

  it('comes with the run of the Owner when that one paid the month, and the pay is shown again', () => {
    const runs = paidByHour();
    runs.isHidden = true;
    expect(netsOf(runs.finish('2026-11', '2026-12-03', { ownerOnly: true }))).toEqual(['2026-11 20880.00']);
    runs.isHidden = false;
    runs.more = perHour({ notPaidFrom: parseDay('2026-12-01') });
    expect(runs.calculate('2026-12')).toBeNull();
    expect(linesOf(runs.finish('2026-12', '2027-01-03', { ownerOnly: true }))).toEqual(['Arrears for November 2026 720.00']);
    expect([runs.calculate('2027-01'), runs.calculate('2027-01', { ownerOnly: true })]).toEqual([null, null]);
  });

  it('is not paid again when the month after has paid it already, whatever ends then', () => {
    const paidTwice = () => {
      const runs = paidByHour();
      runs.finish('2026-11', '2026-12-03');
      // 27 days of work with three Sundays, and the Sunday of 29 November.
      expect(linesOf(runs.finish('2026-12', '2027-01-03'))).toEqual(['Basic pay 21600.00', 'Basic pay 720.00']);
      return runs;
    };
    const marked = paidTwice();
    marked.more = perHour({ notPaidFrom: parseDay('2026-12-01') });
    expect(marked.calculate('2027-01')).toBeNull();
    const left = paidTwice();
    left.more = perHour({ exitDate: parseDay(LAST) });
    expect(left.calculateOther('2026-11', lastPay(LAST))).toMatchObject({ slips: [] });
  });

  it('counts with its end, when an unpaid day in it is put right', () => {
    const exitDate = parseDay(LAST);
    const runs = paidByHour({ exitDate, closedDays: closedDays('2026-11-01', LAST, [LAST]) });
    // 24 days of work and four Sundays.
    expect(netsOf(runs.finish('2026-11', '2026-12-03'))).toEqual(['2026-11 20160.00']);
    runs.more = perHour({ exitDate });
    // The 30th and the Sunday before it.
    expect(linesOf(runs.finishOther('2026-11', '2026-12-04', lastPay(LAST)))).toEqual(['Arrears for November 2026 1440.00']);
  });
});

describe('a last day that is moved back after the payment', () => {
  const overpaid = (runs: Runs) => runs.debts.filter(({ kind }) => kind === 'OVERPAID').map(({ amount }) => amount.toFixed(2));
  const typed = [numberOf('LEAVE_DAYS', 0)];

  it('takes the days off behind it, once HR has changed the working days', () => {
    const runs = new Runs({ entries: [basic], more: { closedDays: closedDays('2026-11-01', '2026-11-30') }, company: companyWith(ALL) });
    runs.finish('2026-11', '2026-12-03');
    const absent = ['21', '23', '24', '25', '26', '27', '28', '30'].map((day) => `2026-11-${day}`);
    runs.more = { exitDate: parseDay('2026-11-20'), closedDays: closedDays('2026-11-01', '2026-11-30', absent) };
    runs.finishOther('2026-11', '2026-12-04', { type: 'LEAVER', lastDay: '2026-11-20', typed });
    // 10 of 30 days of 18,000: eight days of work and two Sundays.
    expect(overpaid(runs)).toEqual(['6000.00']);
  });

  it('takes its share of a part that unpaid days make no smaller', () => {
    const entries = [basic, entry('phone', 3_000, '2026-01-01')];
    const runs = new Runs({ entries, more: { closedDays: closedDays('2026-11-01', '2026-11-30') }, company: companyWith(ALL) });
    expect(netsOf(runs.finish('2026-11', '2026-12-03'))).toEqual(['2026-11 21000.00']);
    const absent = ['21', '23', '24', '25', '26', '27', '28', '30'].map((day) => `2026-11-${day}`);
    runs.more = { exitDate: parseDay('2026-11-20'), closedDays: closedDays('2026-11-01', '2026-11-30', absent) };
    runs.finishOther('2026-11', '2026-12-04', { type: 'LEAVER', lastDay: '2026-11-20', typed });
    // 6,000 of the basic pay, and 10 of 30 days of 3,000.
    expect(overpaid(runs)).toEqual(['7000.00']);
  });

  it('leaves the day off of a week that began before it', () => {
    const runs = new Runs({ entries: [hourly], more: { payType: 'HOURLY', closedDays: closedDays('2026-11-01', '2026-11-30') }, company: companyWith(ALL) });
    runs.finish('2026-11', '2026-12-03');
    runs.more = { payType: 'HOURLY', exitDate: parseDay('2026-11-26'), closedDays: closedDays('2026-11-01', '2026-11-30', ['2026-11-27', '2026-11-28', '2026-11-30']) };
    runs.finishOther('2026-11', '2026-12-04', { type: 'LEAVER', lastDay: '2026-11-26', typed });
    // Three days of 720. The Sunday of the 22nd stays paid, and that of the 29th never was.
    expect(overpaid(runs)).toEqual(['2160.00']);
  });
});

it('maternity leave that ended with the month before still decides the day off of its last week', () => {
  const days = closedDays('2026-12-01', '2027-02-28').map((day): ClosedDay => (day.date >= '2026-12-28' && day.date <= '2026-12-31' ? { ...day, leave: true, leaveKind: 'MATERNITY', paidLeaveHalves: 2, normalMinutes: 0 } : day));
  const more = { payType: 'HOURLY' as const, closedDays: days, maternity: { paidBy: 'ESI' as const, saidOn: parseDay('2026-10-01') } };
  const runs = new Runs({ entries: [hourly], more, company: companyWith({ ...ALL, '2027-02': fromAttendance('ATTENDANCE') }) });
  // 26 days of work and the Sundays 3, 10, 17 and 24, but not 27 December.
  expect(linesOf(runs.finish('2027-01', '2027-02-02'))).toEqual(['Basic pay 21600.00']);
  // 24 days of work, the Sundays 7, 14 and 21, and that of 31 January.
  const result = runs.calculate('2027-02');
  expect(result && 'slips' in result && linesOf(result.slips)).toEqual(['Basic pay 19440.00', 'Basic pay 720.00']);
});
