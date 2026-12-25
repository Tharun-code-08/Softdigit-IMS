import { rosterDays, type RosterHoliday, type RosterPerson } from '../hr-setup/roster-day';
import { parseDay } from '../payroll/pay-lines';
import { askedHalves, countHalves, halfKey, sharedHalf, type LeaveAsk } from './leave-halves';

const SHIFT = { id: 's', name: 'Day', versions: [{ validFrom: null, starts: 540, ends: 1080 }] };
const person = (more: Partial<RosterPerson> = {}): RosterPerson => ({
  joiningDate: null, exitDate: null, status: 'ACTIVE', isActive: true, homeShops: [{ validFrom: null, shopId: 'main' }],
  // Sundays off.
  usual: [{ id: 'u', validFrom: parseDay('2026-01-01'), shift: SHIFT, weeklyOffs: [0] }], days: [], ...more,
});
const CHRISTMAS: RosterHoliday = { date: parseDay('2026-12-25'), name: 'Christmas', allShops: true, shopIds: [] };

const ask = (from: string, to = from, more: Partial<LeaveAsk> = {}): LeaveAsk => ({ from: parseDay(from), to: parseDay(to), part: 'WHOLE', takenOut: [], ...more });
const count = (asked: LeaveAsk, who = person(), holidays = [CHRISTMAS]) => countHalves(asked, rosterDays(who, holidays, asked.from, asked.to));
/** The days of December, each with the halves that count: "24", "26 FIRST". */
const daysOf = (halves: { date: string; half: string }[]) =>
  [...new Set(halves.map(({ date }) => date))].map((date) => {
    const ofDay = halves.filter((one) => one.date === date);
    return ofDay.length === 2 ? date.slice(8) : `${date.slice(8)} ${ofDay[0].half}`;
  });

describe('what a leave asks for', () => {
  it('both halves of each day, in the order of time, without the days taken out', () => {
    const halves = askedHalves(ask('2026-12-30', '2027-01-02', { takenOut: ['2026-12-31'] }));
    expect(halves.map(halfKey)).toEqual(['2026-12-30 FIRST', '2026-12-30 SECOND', '2027-01-01 FIRST', '2027-01-01 SECOND', '2027-01-02 FIRST', '2027-01-02 SECOND']);
    expect(halves.map(halfKey)).toEqual(halves.map(halfKey).sort());
  });

  it('one half of a single day', () => {
    expect(askedHalves(ask('2026-12-24', '2026-12-24', { part: 'SECOND' }))).toEqual([{ date: '2026-12-24', half: 'SECOND' }]);
  });
});

describe('two leaves of one person', () => {
  const other = (one: LeaveAsk) => ({ ...one, requestId: 'other' });

  it('meet on the first half that both ask for', () => {
    expect(sharedHalf(ask('2026-12-20', '2026-12-26'), [other(ask('2026-12-24', '2026-12-31'))])).toEqual({ requestId: 'other', date: '2026-12-24' });
    expect(sharedHalf(ask('2026-12-24', '2026-12-24', { part: 'FIRST' }), [other(ask('2026-12-24'))])).toEqual({ requestId: 'other', date: '2026-12-24' });
  });

  it('do not meet side by side, in the two halves of a day, or on a day taken out', () => {
    expect(sharedHalf(ask('2026-12-20', '2026-12-23'), [other(ask('2026-12-24', '2026-12-31'))])).toBeNull();
    expect(sharedHalf(ask('2026-12-24', '2026-12-24', { part: 'FIRST' }), [other(ask('2026-12-24', '2026-12-24', { part: 'SECOND' }))])).toBeNull();
    expect(sharedHalf(ask('2026-12-24'), [other(ask('2026-12-23', '2026-12-26', { takenOut: ['2026-12-24'] }))])).toBeNull();
    expect(sharedHalf(ask('2026-12-24'), [])).toBeNull();
  });

  it('meet on a holiday too, although nothing counts there', () => {
    expect(count(ask('2026-12-25')).halves).toEqual([]);
    expect(sharedHalf(ask('2026-12-23', '2026-12-25'), [other(ask('2026-12-25', '2026-12-28'))])).toEqual({ requestId: 'other', date: '2026-12-25' });
  });
});

describe('which halves count', () => {
  it('not a holiday, and not a day off', () => {
    const found = count(ask('2026-12-24', '2026-12-31'));
    expect(daysOf(found.halves)).toEqual(['24', '26', '28', '29', '30', '31']);
    expect(found.notCounted).toEqual([{ date: '2026-12-25', why: 'HOLIDAY', name: 'Christmas' }, { date: '2026-12-27', why: 'OFF', name: null }]);
    expect(found.notWorking).toBeNull();
  });

  it('not a holiday on which they have a shift', () => {
    const works = person({ days: [{ date: CHRISTMAS.date, shift: SHIFT }] });
    expect(count(ask('2026-12-25'), works)).toEqual({ halves: [], notCounted: [{ date: '2026-12-25', why: 'HOLIDAY', name: 'Christmas' }], notWorking: null });
  });

  it('a day without a shift does', () => {
    expect(daysOf(count(ask('2026-12-26', '2026-12-28'), person({ usual: [] })).halves)).toEqual(['26', '27', '28']);
  });

  it('one half, also on a day that does not count', () => {
    expect(daysOf(count(ask('2026-12-24', '2026-12-24', { part: 'FIRST' })).halves)).toEqual(['24 FIRST']);
    expect(count(ask('2026-12-27', '2026-12-27', { part: 'FIRST' }))).toMatchObject({ halves: [], notCounted: [{ date: '2026-12-27', why: 'OFF' }] });
  });

  it('a day taken out is not named', () => {
    const found = count(ask('2026-12-24', '2026-12-26', { takenOut: ['2026-12-25', '2026-12-26'] }));
    expect(daysOf(found.halves)).toEqual(['24']);
    expect(found.notCounted).toEqual([]);
  });

  it('nothing outside the time they work here, and the first such day is named', () => {
    const leaves = count(ask('2026-12-24', '2026-12-31'), person({ exitDate: parseDay('2026-12-28') }));
    expect(daysOf(leaves.halves)).toEqual(['24', '26', '28']);
    expect(leaves.notWorking).toBe('2026-12-29');
    expect(leaves.notCounted.map(({ date }) => date)).toEqual(['2026-12-25', '2026-12-27']);
    expect(count(ask('2026-12-23', '2026-12-24'), person({ joiningDate: parseDay('2026-12-24') })).notWorking).toBe('2026-12-23');
  });
});
