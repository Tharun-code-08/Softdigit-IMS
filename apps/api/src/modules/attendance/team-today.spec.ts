import { parseDay } from '../payroll/pay-lines';
import { checkIn, checkOut, dayOf, GENERAL, leave, rejected, workDay } from './attendance.testing';
import type { Day } from './day-result';
import type { PunchFacts } from './punch';
import { barStarts, countOnTime, leavePart, onTimeBars, teamMarks } from './team-today';

const on = (date: string, punches: PunchFacts[], { now = '24 12:00', more = {} }: { now?: string; more?: Parameters<typeof workDay>[2] } = {}) =>
  dayOf(date, [22, 23, 24].map((day) => workDay(`${day}`, GENERAL, `${day}` === date ? more : {})), punches, now, { forHr: true });
const TODAY = parseDay('2026-12-24');

describe('the marks a manager sees', () => {
  const marks = (...punches: PunchFacts[]) => teamMarks(on('24', punches).punches);

  it('are where it was, without internet, and an unsure time', () => {
    expect(marks(checkIn('24 09:00', { marks: ['OUTSIDE', 'TIME_NOT_SURE'], receivedAt: new Date('2026-12-24T06:00:00Z') }))).toEqual(['OUTSIDE', 'TIME_NOT_SURE', 'SENT_LATER']);
    expect(marks(checkIn('24 09:00', { marks: ['NO_LOCATION'] }), checkOut('24 11:00', { marks: ['NO_LOCATION'] }))).toEqual(['NO_LOCATION']);
  });

  it('are not what HR has to look into, and nothing of a check-in that does not count', () => {
    expect(marks(checkIn('24 09:00', { marks: ['FAKE_LOCATION', 'NEW_PHONE'], photo: 'NONE' }))).toEqual([]);
    expect(marks(checkIn('24 09:00', { marks: ['OUTSIDE'], refused: true }), checkIn('24 09:05', { marks: ['OUTSIDE'], ...rejected('24 10:00') }))).toEqual([]);
  });
});

it('leave says how much of the day, and not whether it is paid', () => {
  expect([leave('PAID', 'PAID'), leave('UNPAID', 'UNPAID'), leave('PAID', null), leave(null, 'UNPAID'), null].map(leavePart)).toEqual(['WHOLE', 'WHOLE', 'FIRST', 'SECOND', null]);
});

describe('the chart of who came on time', () => {
  const [EARLY, LATE] = [(day: string) => [checkIn(`${day} 08:58`)], (day: string) => [checkIn(`${day} 09:20`)]];
  const counts = (range: Parameters<typeof onTimeBars>[0], days: Day[]) => onTimeBars(range, TODAY, countOnTime(days)).map(({ count }) => count);

  it('has 7 days, 5 weeks from Monday, or 3 months, and the last one holds today', () => {
    const starts = (range: Parameters<typeof barStarts>[0], today: string) => barStarts(range, parseDay(today)).map((day) => day.toISOString().slice(0, 10));
    expect(starts('WEEK', '2027-01-02')).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(starts('MONTH', '2026-12-24')).toEqual(['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']);
    // A Sunday ends its week, and a Monday begins one.
    expect(starts('MONTH', '2026-12-27').at(-1)).toBe('2026-12-21');
    expect(starts('MONTH', '2026-12-28').at(-1)).toBe('2026-12-28');
    expect(starts('THREE_MONTHS', '2027-01-31')).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
  });

  it('counts each day alone in a week', () => {
    const days = [on('22', EARLY('22')), on('22', EARLY('22')), on('23', EARLY('23')), on('23', LATE('23')), on('24', []), on('24', LATE('24'))];
    expect(counts('WEEK', days)).toEqual([null, null, null, null, 2, 1, 0]);
  });

  it('is the average of the working days of a week or a month, without today', () => {
    const days = [on('22', EARLY('22')), on('22', EARLY('22')), on('23', EARLY('23')), on('23', LATE('23')), on('24', [])];
    expect(counts('MONTH', days)).toEqual([null, null, null, null, 2]);
    expect(counts('THREE_MONTHS', days)).toEqual([null, null, 2]);
    // On the first working day there is only today.
    expect(counts('MONTH', [on('24', EARLY('24'))])).toEqual([null, null, null, null, 1]);
  });

  it('says nothing of today before the shift', () => {
    expect(counts('WEEK', [on('24', [], { now: '24 08:00' })]).at(-1)).toBeNull();
    expect(counts('MONTH', [on('24', [], { now: '24 08:00' })]).at(-1)).toBeNull();
    // Whoever came early is there.
    expect(counts('WEEK', [on('24', [checkIn('24 08:50')], { now: '24 08:55' })]).at(-1)).toBe(1);
  });

  it('does not count a day that HR has set to absent', () => {
    const [came] = [on('24', EARLY('24'))];
    const absent = { ...came, state: 'DONE' as const, first: 'ABSENT' as const, second: 'ABSENT' as const, corrected: { times: null, lookAgain: null, result: { id: 'r', first: 'ABSENT' as const, second: 'ABSENT' as const, reason: 'Did not come', by: null, at: '2026-12-24T06:00:00Z' } } };
    expect(counts('WEEK', [came, absent]).at(-1)).toBe(1);
  });

  it('can go through people in groups', () => {
    const [first, second] = [[on('23', EARLY('23'))], [on('23', EARLY('23')), on('24', LATE('24'))]];
    expect(onTimeBars('WEEK', TODAY, countOnTime(second, countOnTime(first)))).toEqual(onTimeBars('WEEK', TODAY, countOnTime([...first, ...second])));
  });

  it('leaves out who had nothing to check in for', () => {
    const none = [
      on('24', [], { more: { way: 'HR_MARKS' } }), on('24', EARLY('24'), { more: { way: 'NOT_NEEDED' } }), on('24', [], { more: { attendance: false } }),
      on('24', [], { more: { leave: leave('PAID', 'PAID') } }), dayOf('24', [workDay('24', 'OFF')], [], '24 12:00', { forHr: true }),
    ];
    expect(counts('WEEK', none).at(-1)).toBeNull();
    // Half a day of leave: on time for the other half.
    expect(counts('WEEK', [on('24', [checkIn('24 13:55')], { now: '24 15:00', more: { leave: leave('PAID', null) } })]).at(-1)).toBe(1);
  });
});
