import { parseDay } from '../payroll/pay-lines';
import { byHand, checkIn, checkOut, dayOf, GENERAL, leave, workDay } from './attendance.testing';
import type { Day } from './day-result';
import type { PunchFacts } from './punch';
import { memberDay, memberDays, monthAsked } from './team-member';

type More = Parameters<typeof workDay>[2];
type Rest = Parameters<typeof dayOf>[4];
const on = (punches: PunchFacts[], { now = '26 12:00', more = {}, ...rest }: { now?: string; more?: More } & Rest = {}) =>
  dayOf('24', [23, 24, 25].map((day) => workDay(`${day}`, GENERAL, day === 24 ? more : {})), punches, now, { forHr: true, ...rest });
const FULL = [checkIn('24 08:55'), checkOut('24 18:05')];
const TODAY = parseDay('2026-12-24');

describe('a day of somebody as their manager sees it', () => {
  it('has the result, the times and nothing else', () => {
    expect(memberDay(on(FULL))).toEqual({
      date: '2026-12-24', state: 'DONE', first: 'PRESENT', second: 'PRESENT', late: false, checkIn: FULL[0].time.toISOString(), checkOut: FULL[1].time.toISOString(),
      workFrom: '2026-12-24T03:30:00.000Z', workTo: '2026-12-24T12:30:00.000Z', leave: null, kind: 'SHIFT', holiday: null, closedAutomatically: false, closed: false,
    });
  });

  it('unpaid leave is told as leave, whoever set it', () => {
    const told = (day: Day) => { const { first, second } = memberDay(day); return [first, second, leavePartOf(day)]; };
    const leavePartOf = (day: Day) => memberDay(day).leave;
    expect(told(on([], { more: { leave: leave('UNPAID', 'UNPAID') } }))).toEqual(told(on([], { more: { leave: leave('PAID', 'PAID') } })));
    // Set by hand, without any leave behind it. The answer must not differ from that of a paid one.
    expect(told(on(FULL, { corrections: [byHand('UNPAID_LEAVE')] }))).toEqual(['LEAVE', 'LEAVE', null]);
    expect(told(on([], { more: { leave: leave('PAID', 'PAID') } }))).toEqual(['LEAVE', 'LEAVE', null]);
  });

  it('the times of the shift do not say which leave HR set by hand as unpaid', () => {
    const times = (day: Day) => { const { first, second, workFrom, workTo } = memberDay(day); return { first, second, workFrom, workTo }; };
    const whole = times(on([], { more: { leave: leave('PAID', 'PAID') } }));
    expect(whole).toEqual({ first: 'LEAVE', second: 'LEAVE', workFrom: null, workTo: null });
    expect(times(on([], { corrections: [byHand('UNPAID_LEAVE')] }))).toEqual(whole);
    const half = times(on(FULL, { more: { leave: leave('PAID', null) } }));
    expect(half).toMatchObject({ first: 'LEAVE', second: 'PRESENT' });
    expect(times(on(FULL, { corrections: [byHand('UNPAID_LEAVE', 'PRESENT')] }))).toEqual(half);
  });

  it('a day without a result says how much of it is leave', () => {
    const coming = (first: 'PAID' | 'UNPAID' | null, second: 'PAID' | 'UNPAID' | null) => memberDay(on([], { now: '22 12:00', more: { leave: leave(first, second) } }));
    expect(coming('UNPAID', 'UNPAID')).toMatchObject({ state: 'COMING', first: null, second: null, leave: 'WHOLE' });
    expect([coming('PAID', null).leave, coming(null, 'UNPAID').leave]).toEqual(['FIRST', 'SECOND']);
  });

  it('is late as in the list of today: not once HR has set the day to absent', () => {
    const late = [checkIn('24 09:20'), checkOut('24 18:00')];
    expect(memberDay(on(late)).late).toBe(true);
    expect(memberDay(on(late, { corrections: [byHand('ABSENT')] })).late).toBe(false);
  });

  it('a check-out that was forgotten is a mark, without anything that HR has to look into', () => {
    const closed = on([checkIn('24 08:55', { marks: ['FAKE_LOCATION', 'OUTSIDE'] })]);
    expect(closed).toMatchObject({ waitingForHr: true, closedAt: expect.any(String) });
    const told = memberDay(closed);
    expect(told).toMatchObject({ checkOut: null, closedAutomatically: true });
    expect(JSON.stringify(told)).not.toMatch(/waiting|punch|reason|FAKE|OUTSIDE|distance|photo/i);
  });

  it('of a closed month says that it is closed, and not that it would be another one now', () => {
    const told = memberDay({ ...on(FULL), locked: { month: '2026-12', changed: true } });
    expect(told.closed).toBe(true);
    expect(told).not.toHaveProperty('locked');
  });
});

it('the days before the first and after the last working day are left out', () => {
  const days = ['22', '23', '24', '25'].map((day) => ({ ...on(FULL), date: `2026-12-${day}` }));
  const dates = (joiningDate: string | null, exitDate: string | null) => memberDays(days, { joiningDate: joiningDate ? parseDay(joiningDate) : null, exitDate: exitDate ? parseDay(exitDate) : null }).map(({ date }) => date.slice(8));
  expect(dates(null, null)).toEqual(['22', '23', '24', '25']);
  expect(dates('2026-12-23', '2026-12-24')).toEqual(['23', '24']);
  expect(dates('2027-01-01', null)).toEqual([]);
});

it('the month that is asked for: this one without a word, and none that is still to come', () => {
  const told = (month?: string) => monthAsked(month, TODAY).map((day) => day.toISOString().slice(0, 10));
  expect(told()).toEqual(['2026-12-01', '2026-12-31']);
  expect(told('2026-12')).toEqual(told());
  expect(told('2024-02')).toEqual(['2024-02-01', '2024-02-29']);
  expect(() => told('2027-01')).toThrow('Choose this month or one before.');
});
