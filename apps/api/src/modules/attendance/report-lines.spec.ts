import { byHand, checkIn, checkOut, dayOf, GENERAL, workDay } from './attendance.testing';
import { countDays, monthDay } from './day-counts';
import type { PunchFacts } from './punch';
import type { WorkDay } from './punch-days';
import { daysOf, isSearched, totalsOf } from './report-lines';

type What = Parameters<typeof workDay>[1];
type More = Parameters<typeof dayOf>[4] & { day?: Partial<WorkDay>; now?: string };
const day = (what: What, punches: PunchFacts[] = [], { now = '26 12:00', day: more, ...rest }: More = {}) =>
  dayOf('24', [workDay('23', 'OFF'), workDay('24', what, more), workDay('25', 'OFF')], punches, now, { forHr: true, ...rest });
const [IN, OUT] = [checkIn('24 09:00'), checkOut('24 18:00')];
const refused = checkIn('24 09:00', { refused: true });

const whole = day(GENERAL, [IN, OUT]);
const late = day(GENERAL, [checkIn('24 09:10'), OUT]);
const halfLate = day(GENERAL, [checkIn('24 14:30'), OUT]);
const absent = day(GENERAL);
const closed = day(GENERAL, [IN]);
const mixed = day(GENERAL, [], { corrections: [byHand('UNPAID_LEAVE', 'ABSENT')] });
const [off, holiday] = [day('OFF'), day('HOLIDAY')];
const working = day(GENERAL, [IN], { now: '24 12:00' });
const atTheDoor = day(GENERAL, [refused], { now: '24 12:00' });
const noShift = day('NO_SHIFT');
const coming = day(GENERAL, [], { now: '23 12:00' });
const before = day(GENERAL, [IN], { day: { attendance: false } });

describe('the totals of a person', () => {
  it('put each half of a day into one place, and a day without a result into "open"', () => {
    const days = [whole, late, halfLate, absent, closed, mixed, off, holiday, working, atTheDoor, noShift];
    const totals = totalsOf(days)!;
    expect(totals).toEqual({
      present: 3.5, absent: 2, leave: 0, unpaidLeave: 0.5, off: 1, holiday: 1, open: 3, late: 2, lateMinutes: 10 + 270, workedMinutes: whole.workedMinutes + late.workedMinutes + halfLate.workedMinutes + closed.workedMinutes + working.workedMinutes,
      closed: 1, waiting: 5,
    });
    const { present, absent: missed, leave, unpaidLeave, off: free, holiday: holidays, open } = totals;
    expect(present + missed + leave + unpaidLeave + free + holidays + open).toBe(days.length);
    // The month page says the same.
    expect(countDays(days.map(monthDay))).toEqual({ late: totals.late, absent: totals.absent, leave: totals.leave, unpaidLeave: totals.unpaidLeave, waiting: totals.waiting });
  });

  it('leave out days to come and days before attendance started, and are none without any other', () => {
    expect(totalsOf([coming, before, whole])).toEqual(totalsOf([whole]));
    expect(totalsOf([coming, before])).toBeNull();
    expect(totalsOf([])).toBeNull();
  });
});

describe('the days of a report', () => {
  const all = [whole, late, halfLate, absent, closed, mixed, off, working, noShift, coming, before];

  it('late: also when half of the day is absent, with the shift', () => {
    const lines = daysOf('late', all);
    expect(lines).toEqual([{ ...monthDay(late), shift: late.shift }, { ...monthDay(halfLate), shift: halfLate.shift }]);
    expect(lines[0].shift).toMatchObject({ starts: '09:00' });
  });

  it('absent: the whole day or half of it, not unpaid leave alone', () => {
    expect(daysOf('absent', all).map(({ first, second }) => [first, second])).toEqual([['ABSENT', 'PRESENT'], ['ABSENT', 'ABSENT'], ['UNPAID_LEAVE', 'ABSENT']]);
    expect(daysOf('absent', [day(GENERAL, [], { corrections: [byHand('UNPAID_LEAVE')] })])).toEqual([]);
  });
});

it('a search finds a part of the name or of the employee number', () => {
  const asha = { name: 'Asha Rao', employeeCode: 'EMP-00011' };
  for (const typed of [undefined, '', '  ', 'rao', ' ASHA ', 'emp-0001', '11']) expect(isSearched(asha, typed)).toBe(true);
  for (const typed of ['ravi', 'EMP-2', 'asharao']) expect(isSearched(asha, typed)).toBe(false);
});
