import { leave } from '../attendance/attendance.testing';
import { checkIn } from '../attendance/attendance.testing';
import { choice, clockAt, confirmation, full, holiday, on, usual, view, worked, type Given } from '../attendance/extra.testing';
import { parseDay } from '../payroll/pay-lines';
import { whatBlocks, type BlockerFacts } from './blockers';
import { lockedDayOf, sumsOf } from './locked-day';

const FEBRUARY = clockAt('2027-02-02 12:00');
const WEEK = { from: '2027-01-11', to: '2027-01-16' };
/** Worked every day of the week but for what is given. */
const WORKED = ['11', '12', '13', '14', '15', '16'];
const given = ({ punches = [], days = {}, ...more }: Given = {}, without: string[] = []): Given =>
  ({ punches: [...WORKED.filter((day) => !without.includes(day)).flatMap((day) => worked(day, 8)), ...punches], days, clock: FEBRUARY, ...more });
const blocks = (what: Given, more: Partial<Omit<BlockerFacts, 'view'>> = {}) =>
  whatBlocks({ view: view(what), corrections: [], requests: [], hasWaitingPhone: false, closed: new Set(), ...more }, WEEK, FEBRUARY).map(({ code, date, about }) => [code, date.slice(8), about].filter(Boolean).join(' '));

describe('what has to be settled before a month is closed', () => {
  it('nothing, when every day is done', () => {
    expect(blocks(given())).toEqual([]);
  });

  it('an absent day until HR says something about it, and leave needs nothing', () => {
    expect(blocks(given({}, ['12']))).toEqual(['DAY 12']);
    expect(blocks(given({ days: { 12: usual('12', { leave: leave('PAID', 'PAID') }) } }, ['12']))).toEqual([]);
  });

  it('a check-out that nobody made', () => {
    expect(blocks(given({ punches: [checkIn(on('12 09:00'))] }, ['12']))).toEqual(['CHECK_OUT 12']);
  });

  it('requests that wait, whoever has them', () => {
    const corrections = [{ id: 'c1', date: parseDay(full('12')), askedAt: on('13 09:00') }];
    expect(blocks(given(), { corrections, requests: [{ id: 'r1', kind: 'LEAVE', date: full('13') }, { id: 'r2', kind: 'PERMISSION', date: full('14') }, { id: 'r3', kind: 'LEAVE', date: full('20') }] })).toEqual(['REQUEST 12 CORRECTION', 'REQUEST 13 LEAVE', 'REQUEST 14 PERMISSION']);
  });

  it('extra time that is not confirmed, and work on a holiday without a choice', () => {
    const long = given({ punches: worked('12', 10) }, ['12']);
    expect(blocks(long)).toEqual(['EXTRA_TIME 12']);
    expect(blocks({ ...long, facts: { confirmations: [confirmation('12', 'DAY', 120, 120)] } })).toEqual([]);
    const feast = given({ days: { 14: holiday('14') }, punches: worked('14', 5) }, ['14']);
    expect(blocks(feast)).toEqual(['HOLIDAY_WORK 14']);
    expect(blocks({ ...feast, facts: { choices: [choice('14')] } })).toEqual([]);
  });

  it('days that are closed already are not asked about', () => {
    expect(blocks(given({}, ['12']), { closed: new Set([full('12')]) })).toEqual([]);
  });
});

describe('what is kept', () => {
  it('has the day without its check-ins, what HR confirmed, and the sums', () => {
    const seen = view(given({ punches: worked('12', 10), facts: { confirmations: [confirmation('12', 'DAY', 120, 120)] } }, ['12']));
    const day = lockedDayOf(seen, full('12'));
    expect('punches' in day).toBe(false);
    expect(day).toMatchObject({ date: full('12'), first: 'PRESENT', workedMinutes: 600, extra: { day: { found: 120, minutes: 120 }, week: null }, holidayWork: null, standsFor: null });
    const pay = { kind: 'SHIFT', normalMinutes: 480, extraMinutes: 120, permissionMinutes: 0, overLimitMinutes: 0, missedMinutes: 0, holidayHalves: 0 } as never;
    expect(sumsOf([{ day, pay }, { day: { ...day, second: 'ABSENT', workedMinutes: 240 }, pay }])).toMatchObject({ days: { PRESENT: 1.5, ABSENT: 0.5, LEAVE: 0 }, worked: 840, extra: 240, daysWorked: 1.5 });
  });
});
