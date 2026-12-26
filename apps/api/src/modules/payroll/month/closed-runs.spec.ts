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
