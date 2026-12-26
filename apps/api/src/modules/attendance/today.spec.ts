import { byHand, checkIn, checkOut, dayOf, GENERAL, leave, MAIN, SECOND, typed, workDay } from './attendance.testing';
import type { Day } from './day-result';
import type { PunchFacts } from './punch';
import type { WorkDay } from './punch-days';
import { DAY_STATES } from './punches.dto';
import { countToday, placeOf, type DayPlace } from './today';

type What = Parameters<typeof workDay>[1];
type More = Parameters<typeof dayOf>[4] & { day?: Partial<WorkDay> };
const day = (now: string, what: What, punches: PunchFacts[], { day: more, ...rest }: More = {}) => dayOf('24', [workDay('23', 'OFF'), workDay('24', what, more), workDay('25', 'OFF')], punches, now, rest);
const [IN, OUT] = [checkIn('24 09:00'), checkOut('24 18:00')];
const [HR_MARKS, NOT_NEEDED] = [{ way: 'HR_MARKS' as const }, { way: 'NOT_NEEDED' as const }];

/** One of every state, and of every way to get to "done". */
const DAYS: [string, Day, DayPlace | null][] = [
  ['at work', day('24 12:00', GENERAL, [IN]), 'IN'],
  ['at lunch', day('24 13:30', GENERAL, [IN, checkOut('24 13:00')]), 'IN'],
  ['no check-out yet, after the shift', day('24 19:00', GENERAL, [IN]), 'IN'],
  ['a check-out alone', day('24 19:00', GENERAL, [OUT]), 'IN'],
  ['worked', day('24 19:00', GENERAL, [IN, OUT]), 'IN'],
  ['worked half the day', day('24 19:00', GENERAL, [checkIn('24 14:30'), OUT]), 'IN'],
  ['worked on their day off', day('24 19:00', 'OFF', [IN, OUT]), 'IN'],
  ['worked on a holiday', day('24 19:00', 'HOLIDAY', [IN, OUT]), 'IN'],
  ['worked without a shift', day('24 19:00', 'NO_SHIFT', [IN, OUT]), 'IN'],
  ['worked outside the shift only', day('24 21:00', GENERAL, [checkIn('24 18:30'), checkOut('24 20:30')]), 'IN'],
  ['times typed by HR', day('24 19:00', GENERAL, [], { corrections: [typed('24 09:00', '24 18:00', '24 18:30')] }), 'IN'],
  ['present by hand', day('24 19:00', GENERAL, [], { corrections: [byHand('PRESENT', 'ABSENT', '24 18:30')] }), 'IN'],
  ['there without having to check in', day('24 12:00', GENERAL, [], { day: NOT_NEEDED }), 'IN'],
  ['checked in before the shift, without having to', day('24 08:50', GENERAL, [checkIn('24 08:45')], { day: NOT_NEEDED }), 'IN'],
  ['absent by hand, with a check-in', day('24 19:00', GENERAL, [IN, OUT], { corrections: [byHand('ABSENT', 'ABSENT', '24 18:30')] }), 'NOT_IN'],
  ['unpaid by hand', day('24 19:00', GENERAL, [], { corrections: [byHand('UNPAID_LEAVE', 'UNPAID_LEAVE', '24 18:30')] }), 'NOT_IN'],
  ['did not come', day('24 09:01', GENERAL, []), 'NOT_IN'],
  ['did not come, and it is over', day('26 00:00', GENERAL, []), 'NOT_IN'],
  ['before the shift', day('24 08:59', GENERAL, []), 'STARTS_LATER'],
  ['another day', day('23 12:00', GENERAL, []), 'STARTS_LATER'],
  ['a day off', day('24 12:00', 'OFF', []), 'OFF'],
  ['a holiday', day('24 12:00', 'HOLIDAY', []), 'OFF'],
  ['no shift', day('24 12:00', 'NO_SHIFT', []), 'NO_SHIFT'],
  ['HR marks it, before the shift', day('24 08:00', GENERAL, [], { day: HR_MARKS }), 'HR_MARKS'],
  ['HR marks it', day('24 12:00', GENERAL, [], { day: HR_MARKS }), 'HR_MARKS'],
  ['a shift on a holiday, and nobody came', day('26 00:00', GENERAL, [], { day: { holiday: 'Pongal' } }), 'OFF'],
  ['a shift on a holiday, and nobody has to check in', day('24 12:00', GENERAL, [], { day: { ...NOT_NEEDED, holiday: 'Pongal' } }), 'HR_MARKS'],
  ['attendance has not started', day('24 12:00', GENERAL, [IN], { day: { attendance: false } }), null],
];

describe('where everybody stands on a day', () => {
  it.each(DAYS)('%s', (_name, one, place) => {
    expect(placeOf(one)).toBe(place);
  });

  it('on leave: the whole day, paid or not, also before it has come, and only when nobody came', () => {
    const onLeave = (now: string, first: Parameters<typeof leave>[0], second: Parameters<typeof leave>[1], more: Parameters<typeof day>[3] = {}, punches = [] as PunchFacts[]) => placeOf(day(now, GENERAL, punches, { ...more, day: { leave: leave(first, second) } }));
    expect([onLeave('24 08:00', 'PAID', 'PAID'), onLeave('23 12:00', 'PAID', 'UNPAID'), onLeave('26 12:00', 'UNPAID', 'UNPAID')]).toEqual(['ON_LEAVE', 'ON_LEAVE', 'ON_LEAVE']);
    expect(onLeave('24 19:00', 'PAID', 'PAID', {}, [IN, OUT])).toBe('IN');
    expect(onLeave('26 12:00', 'PAID', null)).toBe('NOT_IN');
    expect(onLeave('24 19:00', 'PAID', null, {}, [checkIn('24 14:00'), OUT])).toBe('IN');
  });

  it('has a day of every state here', () => {
    expect([...new Set(DAYS.map(([, { state }]) => state))].sort()).toEqual([...DAY_STATES].sort());
  });
});

describe('the numbers of today', () => {
  const row = (one: Day, shop: typeof MAIN | null = MAIN) => ({ shop, day: one, place: placeOf(one) });
  const NONE = { in: 0, late: 0, notIn: 0, onLeave: null, startsLater: 0, off: 0, noShift: 0, hrMarks: 0 };

  it('counts everybody once, whatever their day is', () => {
    const { counts, notStarted, shops } = countToday(DAYS.map(([, one]) => row(one)));
    const { late, onLeave, ...others } = counts;
    expect(onLeave).toBeNull();
    expect(Object.values(others).reduce((sum, count) => sum + count, 0) + notStarted).toBe(DAYS.length);
    expect(late).toBeLessThanOrEqual(counts.in);
    expect(counts).toEqual({ in: 14, late: 2, notIn: 4, onLeave: null, startsLater: 2, off: 3, noShift: 1, hrMarks: 3 });
    expect(shops).toEqual([{ shop: MAIN, ...counts }]);
  });

  it('is late only as a part of in', () => {
    const late = checkIn('24 09:10');
    const now = '24 19:00';
    expect(countToday([row(day(now, GENERAL, [late, OUT])), row(day(now, GENERAL, [late, OUT], { corrections: [byHand('ABSENT', 'ABSENT', '24 18:30')] }))]).counts).toEqual({ ...NONE, in: 1, late: 1, notIn: 1 });
  });

  it('has a line for each shop by its name, those without a shop at the end, and none for a shop that has not started', () => {
    const [off, absent] = [day('24 12:00', 'OFF', []), day('24 12:00', GENERAL, [])];
    const closed = day('24 12:00', GENERAL, [], { day: { attendance: false } });
    expect(countToday([row(off, null), row(off, SECOND), row(absent), row(off), row(closed, { id: 'third', name: 'A third shop' })])).toEqual({
      counts: { ...NONE, off: 3, notIn: 1 }, notStarted: 1,
      shops: [{ shop: MAIN, ...NONE, off: 1, notIn: 1 }, { shop: SECOND, ...NONE, off: 1 }, { shop: null, ...NONE, off: 1 }],
    });
    expect(countToday([])).toEqual({ counts: NONE, notStarted: 0, shops: [] });
  });
});
