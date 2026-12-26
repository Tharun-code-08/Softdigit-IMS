import type { RosterPerson } from '../hr-setup/roster-day';
import { parseDay } from '../payroll/pay-lines';
import { accepted, at, checkIn, checkOut, GENERAL, INDIA, leave, MAIN, NIGHT, rejected, SECOND, shift, typed, workDay } from './attendance.testing';
import { basisOf, type Correction } from './corrections';
import type { PunchFacts } from './punch';
import { lastCheckOut, punchesByDay, shiftSpan, workDays, type WorkDay, type WorkDayFacts } from './punch-days';

/** { 24: ["IN 24 08:58", ...] }, with "late" behind a check-out after its last time. */
const where = (days: WorkDay[], ...punches: PunchFacts[]) => whereWith(days, {}, ...punches);
/** The same with the times HR typed, by the day: { 24: typed("24 09:00", null) }. */
const whereWith = (days: WorkDay[], times: Record<string, ReturnType<typeof typed>>, ...punches: PunchFacts[]) =>
  Object.fromEntries([...punchesByDay(days, { punches, corrections: new Map(Object.entries(times).map(([day, one]) => [`2026-12-${day}`, [{ basis: basisOf(days[0]), ...one } as Correction]])) }, INDIA)].map(([date, list]) => [date.slice(8), list.map(({ id, afterTime }) => (afterTime ? `${id} late` : id))]));
/** The day of one check-in. */
const dayOfIn = (days: WorkDay[], time: string) => Object.keys(where(days, checkIn(time)))[0];

describe('the shift of a day as instants', () => {
  const span = (day: string, given: Parameters<typeof workDay>[1], zone = INDIA) => {
    const found = shiftSpan(workDay(day, given), zone);
    return found && [found.from, found.to, ...(found.rest ? [found.rest.from, found.rest.to] : [])].map((time) => new Date(time).toISOString().slice(5, 16));
  };

  it('in the time zone of the company, over midnight, with the rest on either side', () => {
    expect(span('24', GENERAL)).toEqual(['12-24T03:30', '12-24T12:30', '12-24T07:30', '12-24T08:30']);
    expect(span('24', shift('22:00', '06:00', '01:00', '02:00'))).toEqual(['12-24T16:30', '12-25T00:30', '12-24T19:30', '12-24T20:30']);
    expect(span('24', shift('20:00', '05:00', '23:30', '00:30'))).toEqual(['12-24T14:30', '12-24T23:30', '12-24T18:00', '12-24T19:00']);
    expect(span('31', shift('16:00', '00:00'))).toEqual(['12-31T10:30', '12-31T18:30']);
    expect(span('24', 'OFF')).toBeNull();
  });

  it('follows the clocks when they change', () => {
    // Berlin: 28 to 29 March 2026 is an hour shorter, 24 to 25 October 2026 an hour longer.
    expect(span('2026-03-28', NIGHT, 'Europe/Berlin')).toEqual(['03-28T21:00', '03-29T04:00']);
    expect(span('2026-10-24', NIGHT, 'Europe/Berlin')).toEqual(['10-24T20:00', '10-25T05:00']);
    expect(span('2026-10-25', GENERAL, 'Europe/Berlin')).toEqual(['10-25T08:00', '10-25T17:00', '10-25T12:00', '10-25T13:00']);
  });
});

it('the last time for the check-out', () => {
  const general = shiftSpan(workDay('24', GENERAL), INDIA);
  const until = (span: typeof general, time: string | null) => lastCheckOut(span, time === null ? null : at(time).getTime());
  expect(until(general, null)).toBe(at('24 22:00').getTime());
  expect(until(general, '24 17:59')).toBe(at('24 22:00').getTime());
  // Nothing says when somebody goes who came at or after the end.
  expect(until(general, '24 18:00')).toBe(at('25 06:00').getTime());
  expect(until(null, '24 10:00')).toBe(at('24 22:00').getTime());
  expect(until(null, null)).toBeNull();
});

it('leave never moves a check-in or a check-out to another day', () => {
  const taps = [checkIn('24 21:00'), checkOut('25 03:00'), checkIn('25 09:30'), checkOut('25 23:30'), checkIn('26 08:00')];
  const days = (halves: WorkDay['leave']) => [workDay('23', 'OFF'), workDay('24', NIGHT, { leave: halves }), workDay('25', GENERAL, { leave: halves }), workDay('26', GENERAL)];
  const without = where(days(null), ...taps);
  for (const halves of [leave('PAID', null), leave(null, 'UNPAID'), leave('PAID', 'PAID')]) expect(where(days(halves), ...taps)).toEqual(without);
});

it('a day off and a holiday have no leave, whatever is stored', () => {
  const stored = leave('PAID', 'PAID');
  const person: RosterPerson = {
    joiningDate: null, exitDate: null, status: 'ACTIVE', isActive: true, homeShops: [{ validFrom: null, shopId: null }], days: [],
    usual: [{ id: 'u', validFrom: parseDay('2026-01-01'), shift: { id: 'day', name: 'Day', versions: [{ validFrom: null, starts: 540, ends: 1080 }] }, weeklyOffs: [0] }],
  };
  const versions = [{ validFrom: null, starts: 540, ends: 1080, restFrom: null, restTo: null, graceMinutes: 0 }];
  const found = workDays({
    person, holidays: [{ date: parseDay('2026-12-25'), name: 'Christmas', allShops: true, shopIds: [] }], shifts: [{ id: 'day', versions }], shops: [], rules: [], dateOfBirth: null, settings: [],
    leave: new Map(['2026-12-25', '2026-12-26', '2026-12-27'].map((date) => [date, stored])),
  }, parseDay('2026-12-25'), parseDay('2026-12-28'));
  expect(found.map(({ leave: halves }) => halves)).toEqual([null, stored, null, null]);
});

describe('the day of a check-in', () => {
  it('the window goes from exactly 4 hours before the start to exactly 4 hours after the end', () => {
    const early = [workDay('24', 'OFF'), workDay('25', shift('02:00', '10:00'))];
    expect(dayOfIn(early, '24 22:00')).toBe('25');
    expect(dayOfIn(early, '24 21:59:59.999')).toBe('24');
    const night = [workDay('24', NIGHT), workDay('25', 'OFF')];
    expect(dayOfIn(night, '25 10:00')).toBe('24');
    expect(dayOfIn(night, '25 10:00:00.001')).toBe('25');
  });

  it('in two windows: the shift whose start is nearer, and the earlier one when both are as near', () => {
    const days = [workDay('24', shift('20:00', '23:00')), workDay('25', shift('01:00', '05:00'))];
    expect(dayOfIn(days, '24 22:29')).toBe('24');
    expect(dayOfIn(days, '24 22:30')).toBe('24');
    expect(dayOfIn(days, '24 22:31')).toBe('25');
    expect(dayOfIn([...days].reverse(), '24 22:30')).toBe('24');
  });

  it('a night shift and the morning after it', () => {
    const days = [workDay('24', NIGHT), workDay('25', GENERAL)];
    expect(dayOfIn(days, '25 04:59')).toBe('24');
    expect(dayOfIn(days, '25 05:30')).toBe('25');
    expect(dayOfIn(days, '24 18:00')).toBe('24');
  });

  it('in no window: its calendar day, also when that day has a shift, in the time zone of the company', () => {
    const days = [workDay('24', shift('09:00', '13:00')), workDay('25', 'OFF')];
    expect(dayOfIn(days, '24 19:00')).toBe('24');
    expect(dayOfIn(days, '24 04:00')).toBe('24');
    // 00:30 in India is still the day before in UTC.
    expect(dayOfIn(days, '25 00:30')).toBe('25');
    expect(dayOfIn([], '25 00:30')).toBe('25');
  });
});

describe('the day of a check-out', () => {
  const general = [workDay('23', GENERAL), workDay('24', GENERAL), workDay('25', GENERAL)];
  const free = [workDay('24', 'NO_SHIFT'), workDay('25', 'NO_SHIFT')];

  it('is that of the check-in before it, over midnight too', () => {
    expect(where(general, checkIn('24 08:58'), checkOut('24 18:02'))).toEqual({ 24: ['IN 24 08:58', 'OUT 24 18:02'] });
    expect(where([workDay('24', NIGHT), workDay('25', GENERAL)], checkIn('24 21:55'), checkOut('25 06:05'))).toEqual({ 24: ['IN 24 21:55', 'OUT 25 06:05'] });
    expect(where(free, checkIn('24 20:00'), checkOut('25 02:00'))).toEqual({ 24: ['IN 24 20:00', 'OUT 25 02:00'] });
  });

  it('after the shift: until exactly 4 hours after its end, then it is late', () => {
    expect(where(general, checkIn('24 09:00'), checkOut('24 22:00'))).toEqual({ 24: ['IN 24 09:00', 'OUT 24 22:00'] });
    expect(where(general, checkIn('24 09:00'), checkOut('24 22:00:00.001'))).toEqual({ 24: ['IN 24 09:00', 'OUT 24 22:00:00.001 late'] });
  });

  it.each(['NO_SHIFT', 'OFF', 'HOLIDAY'] as const)('%s: until exactly 12 hours after the check-in, then it is late', (kind) => {
    const days = [workDay('24', kind), workDay('25', kind)];
    expect(where(days, checkIn('24 09:00'), checkOut('24 21:00'))).toEqual({ 24: ['IN 24 09:00', 'OUT 24 21:00'] });
    expect(where(days, checkIn('24 09:00'), checkOut('24 21:00:00.001'))).toEqual({ 24: ['IN 24 09:00', 'OUT 24 21:00:00.001 late'] });
  });

  it('exactly 24 hours after the check-in it still belongs to it, later it stands alone on its own day', () => {
    expect(where(free, checkIn('24 09:00'), checkOut('25 09:00'))).toEqual({ 24: ['IN 24 09:00', 'OUT 25 09:00 late'] });
    expect(where(free, checkIn('24 09:00'), checkOut('25 09:00:00.001'))).toEqual({ 24: ['IN 24 09:00'], 25: ['OUT 25 09:00:00.001'] });
  });

  it('in time for a very long shift it belongs to it, also after 24 hours', () => {
    const days = [workDay('24', shift('06:00', '04:00')), workDay('25', 'OFF')];
    expect(where(days, checkIn('24 02:30'), checkOut('25 08:00'))).toEqual({ 24: ['IN 24 02:30', 'OUT 25 08:00'] });
  });

  it('alone: the window or the calendar day of its own time', () => {
    expect(where([workDay('24', NIGHT), workDay('25', 'OFF')], checkOut('25 06:05'))).toEqual({ 24: ['OUT 25 06:05'] });
    expect(where(free, checkOut('25 06:05'))).toEqual({ 25: ['OUT 25 06:05'] });
  });

  it('a check-in somebody forgot to close does not take the check-out of the next day', () => {
    expect(where(general, checkIn('23 17:00'), checkIn('24 09:00'), checkOut('24 13:00'), checkOut('24 16:00'))).toEqual({
      23: ['IN 23 17:00'], 24: ['IN 24 09:00', 'OUT 24 13:00', 'OUT 24 16:00'],
    });
  });

  it('a second check-out stays with the first while it is in time, and is alone after that', () => {
    const days = [workDay('24', NIGHT), workDay('25', GENERAL)];
    expect(where(days, checkIn('24 21:55'), checkOut('25 06:00'), checkOut('25 06:05'))).toEqual({ 24: ['IN 24 21:55', 'OUT 25 06:00', 'OUT 25 06:05'] });
    // Tapped "out" instead of "in" in the morning: the new day has to show it.
    expect(where(general, checkIn('24 09:00'), checkOut('24 18:00'), checkOut('25 08:55'))).toEqual({ 24: ['IN 24 09:00', 'OUT 24 18:00'], 25: ['OUT 25 08:55'] });
  });

  it('out for lunch and in again', () => {
    const punches = [checkIn('24 09:00'), checkOut('24 13:00'), checkIn('24 14:00'), checkOut('24 18:00')];
    expect(where(general, ...punches)).toEqual({ 24: punches.map(({ id }) => id) });
  });

  it('came at the end of the shift or later: 12 hours from then', () => {
    expect(where(general, checkIn('24 18:00'), checkOut('25 06:00'))).toEqual({ 24: ['IN 24 18:00', 'OUT 25 06:00'] });
    expect(where(general, checkIn('24 18:00'), checkOut('25 06:00:00.001'))).toEqual({ 24: ['IN 24 18:00', 'OUT 25 06:00:00.001 late'] });
  });
});

describe('a check-in that HR typed', () => {
  const general = [workDay('23', GENERAL), workDay('24', GENERAL), workDay('25', GENERAL)];
  const free = [workDay('24', 'NO_SHIFT'), workDay('25', 'NO_SHIFT')];
  const forgotten = checkIn('23 14:00');

  it('takes the check-out after it, also when nobody checked out the day before', () => {
    expect(where(general, forgotten, checkOut('24 13:05'))).toEqual({ 23: ['IN 23 14:00', 'OUT 24 13:05 late'] });
    expect(whereWith(general, { 24: typed('24 09:00', null) }, forgotten, checkOut('24 13:05'))).toEqual({ 23: ['IN 23 14:00'], 24: ['OUT 24 13:05'] });
    // A refused one at the door changes nothing.
    expect(whereWith(general, { 24: typed('24 09:00', null) }, forgotten, checkIn('24 09:01', { refused: true }), checkOut('24 13:05'))).toEqual({ 23: ['IN 23 14:00'], 24: ['IN 24 09:01', 'OUT 24 13:05'] });
  });

  it('without a shift: over midnight, until 12 hours after it, then the check-out is late', () => {
    const evening = { 24: typed('24 22:00', null) };
    expect(whereWith(free, evening, checkOut('25 02:00'))).toEqual({ 24: ['OUT 25 02:00'] });
    expect(whereWith(free, evening, checkOut('25 10:00'))).toEqual({ 24: ['OUT 25 10:00'] });
    expect(whereWith(free, evening, checkOut('25 10:00:00.001'))).toEqual({ 24: ['OUT 25 10:00:00.001 late'] });
  });

  it('belongs to the day it was typed for, also after midnight', () => {
    const days = [workDay('24', NIGHT), workDay('25', GENERAL)];
    expect(where(days, checkOut('25 06:05'))).toEqual({ 25: ['OUT 25 06:05'] });
    expect(whereWith(days, { 24: typed('25 00:30', null) }, checkOut('25 06:05'))).toEqual({ 24: ['OUT 25 06:05'] });
  });

  it('with a typed check-out it is closed: only what is in time for it still belongs to it', () => {
    expect(whereWith(general, { 24: typed('24 09:00', null) }, checkOut('25 08:55'))).toEqual({ 24: ['OUT 25 08:55 late'] });
    expect(whereWith(general, { 24: typed('24 09:00', '24 18:00') }, checkOut('24 18:10'), checkOut('25 08:55'))).toEqual({ 24: ['OUT 24 18:10'], 25: ['OUT 25 08:55'] });
  });

  it('does not take a check-out of the same minute, and none once it was undone', () => {
    expect(whereWith(general, { 24: typed('24 09:00', null) }, forgotten, checkOut('24 09:00:40'))).toEqual({ 23: ['IN 23 14:00', 'OUT 24 09:00:40 late'] });
    expect(whereWith(general, { 24: typed('24 09:00', null, '24 10:00', { undoneAt: at('24 11:00') }) }, forgotten, checkOut('24 13:05'))).toEqual({ 23: ['IN 23 14:00', 'OUT 24 13:05 late'] });
  });

  it('a later check-in of the phone goes before it', () => {
    expect(whereWith(general, { 24: typed('24 14:00', null) }, checkIn('25 09:00'), checkOut('25 13:00'))).toEqual({ 25: ['IN 25 09:00', 'OUT 25 13:00'] });
  });
});

describe('check-ins that do not count', () => {
  const days = [workDay('24', NIGHT), workDay('25', GENERAL)];

  it('stand where they would count, and move nothing', () => {
    const refusedOut = checkOut('25 05:30', { refused: true });
    expect(where(days, checkIn('24 21:55'), refusedOut, checkOut('25 06:05'))).toEqual({ 24: ['IN 24 21:55', 'OUT 25 05:30', 'OUT 25 06:05'] });
    // A refused check-in takes no check-out: this one falls into the window of the morning.
    expect(where(days, checkIn('24 21:55', { refused: true }), checkOut('25 06:05'))).toEqual({ 24: ['IN 24 21:55'], 25: ['OUT 25 06:05'] });
  });

  it('a refused check-in that HR accepts later takes its check-out', () => {
    expect(where(days, checkIn('24 21:55', { refused: true, ...accepted('26 10:00') }), checkOut('25 06:05'))).toEqual({ 24: ['IN 24 21:55', 'OUT 25 06:05'] });
  });

  it('a rejected check-in loses it', () => {
    expect(where(days, checkIn('24 21:55', rejected('26 10:00')), checkOut('25 06:05'))).toEqual({ 24: ['IN 24 21:55'], 25: ['OUT 25 06:05'] });
  });
});

it('the order in which they arrive changes nothing, also for two at the same moment', () => {
  const days = [workDay('24', NIGHT), workDay('25', GENERAL)];
  const [a, b, c, d] = [checkIn('24 21:55'), checkOut('25 06:05'), checkIn('25 08:55'), checkOut('25 08:55', { id: 'A' })];
  const expected = { 24: ['IN 24 21:55', 'OUT 25 06:05'], 25: ['IN 25 08:55', 'A'] };
  for (const order of [[a, b, c, d], [d, c, b, a], [b, d, a, c], [c, a, d, b]]) expect(where(days, ...order)).toEqual(expected);
});

describe('the days of a person', () => {
  const minutes = (hours: number) => hours * 60;
  const MORNING = { id: 'morning', name: 'Morning', versions: [
    { validFrom: null, starts: minutes(9), ends: minutes(18), restFrom: minutes(13), restTo: minutes(14), graceMinutes: 10 },
    { validFrom: parseDay('2026-12-26'), starts: minutes(22), ends: minutes(6), restFrom: null, restTo: null, graceMinutes: 0 },
  ] };
  const person = (more: Partial<RosterPerson> = {}): RosterPerson => ({
    joiningDate: null, exitDate: null, status: 'ACTIVE', isActive: true, homeShops: [{ validFrom: null, shopId: 'main' }],
    usual: [{ id: 'u', validFrom: parseDay('2026-01-01'), shift: MORNING, weeklyOffs: [] }], days: [], ...more,
  });
  const from = (day: string | null) => (day ? parseDay(day) : null);
  const facts = (more: Partial<WorkDayFacts> = {}): WorkDayFacts => ({
    person: person(), holidays: [], shifts: [MORNING], shops: [{ ...MAIN, attendanceFrom: from('2026-12-24') }, { ...SECOND, attendanceFrom: from('2026-12-26') }],
    rules: [], dateOfBirth: null, settings: [], leave: new Map(), ...more,
  });
  const days = (more: Partial<WorkDayFacts>, first: string, last: string) => workDays(facts(more), parseDay(first), parseDay(last));
  const begun = (more: Partial<WorkDayFacts>) => days(more, '2026-12-22', '2026-12-28').filter(({ attendance }) => attendance).map(({ date }) => date.slice(8)).join(' ');

  it('have the shift with rest and grace of the version that holds, the shop and the way', () => {
    expect(days({}, '2026-12-25', '2026-12-26')).toEqual([
      { date: '2026-12-25', kind: 'SHIFT', holiday: null, shift: { id: 'morning', name: 'Morning', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 10 }, shop: MAIN, attendance: true, way: 'PHONE', forgotten: 'CLOSE', leave: null },
      { date: '2026-12-26', kind: 'SHIFT', holiday: null, shift: { id: 'morning', name: 'Morning', starts: '22:00', ends: '06:00', restFrom: null, restTo: null, graceMinutes: 0 }, shop: MAIN, attendance: true, way: 'PHONE', forgotten: 'CLOSE', leave: null },
    ]);
  });

  it('attendance begins on the first day of the shop', () => {
    expect(begun({})).toBe('24 25 26 27 28');
    expect(begun({ person: person({ homeShops: [{ validFrom: null, shopId: 'second' }] }) })).toBe('26 27 28');
    expect(begun({ shops: [{ ...MAIN, attendanceFrom: null }, { ...SECOND, attendanceFrom: from('2026-12-01') }] })).toBe('');
  });

  it('without a shop: on the earliest first day in the company', () => {
    const nobodys = person({ homeShops: [{ validFrom: null, shopId: null }] });
    expect(begun({ person: nobodys })).toBe('24 25 26 27 28');
    expect(begun({ person: nobodys, shops: [{ ...MAIN, attendanceFrom: null }] })).toBe('');
  });

  it('a move between shops with different first days: each day by the shop of that day', () => {
    const moved = person({ homeShops: [{ validFrom: null, shopId: 'main' }, { validFrom: parseDay('2026-12-25'), shopId: 'second' }] });
    expect(begun({ person: moved })).toBe('24 26 27 28');
    expect(days({ person: moved }, '2026-12-24', '2026-12-25').map(({ shop }) => shop)).toEqual([MAIN, SECOND]);
  });

  it('the way is that of each day, also over the 18th birthday', () => {
    const ways = (more: Partial<WorkDayFacts>) => days(more, '2026-12-24', '2026-12-26').map(({ way }) => way);
    expect(ways({ rules: [{ validFrom: parseDay('2026-12-25'), way: 'NOT_NEEDED', shopIds: [], outside: false }] })).toEqual(['PHONE', 'NOT_NEEDED', 'NOT_NEEDED']);
    expect(ways({ dateOfBirth: parseDay('2008-12-26') })).toEqual(['HR_MARKS', 'HR_MARKS', 'PHONE']);
  });

  it('what happens without a check-out is the setting of each day', () => {
    const settings = [{ key: 'FORGOTTEN_CHECK_OUT', value: 'LEAVE_OPEN', validFrom: parseDay('2026-12-25') }, { key: 'FORGOTTEN_CHECK_OUT', value: 'CLOSE', validFrom: parseDay('2026-12-26') }];
    expect(days({ settings }, '2026-12-24', '2026-12-26').map(({ forgotten }) => forgotten)).toEqual(['CLOSE', 'LEAVE_OPEN', 'CLOSE']);
  });
});
