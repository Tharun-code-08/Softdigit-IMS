import { parseDay } from '../payroll/pay-lines';
import { byHand, checkIn, checkOut, dayOf, GENERAL, leave, workDay } from './attendance.testing';
import type { Day } from './day-result';
import { asLockedForExtra } from './locked-days';
import type { PunchFacts } from './punch';
import { memberDay, memberDays, monthAsked } from './team-member';
import { asManagerSees, teamLine } from './team-today';

type More = Parameters<typeof workDay>[2];
type Rest = NonNullable<Parameters<typeof dayOf>[4]>;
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

  describe('whether something is unpaid is never told', () => {
    const WHO = { employeeId: 'a', name: 'Asha', designation: null };
    /** All that a manager gets of the day, in the list of today and in the month. */
    const seen = (day: Day) => { const shown = asManagerSees(day); return { line: teamLine(WHO, shown), day: memberDay(shown) }; };
    const AFTERNOON = [checkIn('24 13:30'), checkOut('24 18:05')];
    const WAYS = [['nobody came', []], ['they came in the afternoon', AFTERNOON], ['they came all day', FULL]] as const;
    const TIMES = ['24 08:00', '24 12:00', '24 20:00', '26 12:00'];

    it.each(WAYS)('approved leave is the same, paid or not, and when HR set it to unpaid: %s', (_, punches) => {
      const day = (first: 'PAID' | 'UNPAID' | null, second: 'PAID' | 'UNPAID' | null, corrections: Rest['corrections'] = []) => seen(on([...punches], { more: { leave: leave(first, second) }, corrections }));
      expect(day('UNPAID', 'UNPAID')).toEqual(day('PAID', 'PAID'));
      expect(day('UNPAID', null)).toEqual(day('PAID', null));
      expect(day('PAID', 'PAID', [byHand('UNPAID_LEAVE')]).day).toMatchObject({ first: 'LEAVE', second: 'LEAVE', workFrom: null });
      expect(day('PAID', 'PAID', [byHand('UNPAID_LEAVE')])).toEqual(day('PAID', 'PAID'));
    });

    it('nor on the day itself', () => {
      for (const now of TIMES) {
        const day = (corrections: Rest['corrections'] = []) => seen(on([], { now, more: { leave: leave('PAID', 'PAID') }, corrections }));
        expect(day().line).toMatchObject({ place: 'ON_LEAVE', leave: 'WHOLE', workFrom: null });
        expect(day([byHand('UNPAID_LEAVE', 'UNPAID_LEAVE', '24 07:30')])).toEqual(day());
      }
    });

    it.each(WAYS)('without leave, everything that HR sets as not worked is the same: %s', (_, punches) => {
      const day = (...halves: Parameters<typeof byHand>) => seen(on([...punches], { corrections: [byHand(...halves)] }));
      expect(day('UNPAID_LEAVE')).toEqual(day('ABSENT'));
      expect(day('UNPAID_LEAVE').day).toMatchObject({ first: 'NOT_AT_WORK', second: 'NOT_AT_WORK', leave: null, late: false });
      expect(day('UNPAID_LEAVE', 'PRESENT')).toEqual(day('ABSENT', 'PRESENT'));
      expect(day('PRESENT', 'UNPAID_LEAVE')).toEqual(day('PRESENT', 'ABSENT'));
      expect(day('UNPAID_LEAVE', 'PRESENT').day).toMatchObject({ first: 'NOT_AT_WORK', second: 'PRESENT', leave: null });
    });

    it('half a day of leave starts the work in the middle, so whoever comes then is not late', () => {
      expect(seen(on(AFTERNOON, { more: { leave: leave('UNPAID', null) } })).day).toMatchObject({ first: 'LEAVE', second: 'PRESENT', late: false, workFrom: '2026-12-24T08:30:00.000Z' });
    });

    it('nor in a closed month, when HR changed the day after it was paid', () => {
      const paid = on([], { more: { leave: leave('PAID', 'PAID') } });
      const theirs = { facts: { days: [], punches: [], confirmed: new Map(), corrections: new Map(), kept: new Map() } } as never;
      const closed = (result: 'UNPAID_LEAVE' | null) => {
        const pay = { normalMinutes: 0, extraMinutes: 0 } as never;
        const { punches: _, ...day } = paid;
        const change = result && { first: result, second: result, pay, at: new Date('2027-01-05T00:00:00Z') };
        return seen(asLockedForExtra(paid, { lockId: 'l', month: '2026-12', lockedAt: new Date('2027-01-02T00:00:00Z'), day: day as never, pay, change }, theirs));
      };
      expect(closed(null).line).toMatchObject({ place: 'ON_LEAVE', leave: 'WHOLE' });
      expect(closed('UNPAID_LEAVE')).toEqual(closed(null));
    });

    it('absent is still told of whoever did not come', () => {
      expect(memberDay(on([]))).toMatchObject({ first: 'ABSENT', second: 'ABSENT' });
    });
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
    // One that came later, and that HR chose.
    expect(memberDay({ ...closed, checkOut: FULL[1].time.toISOString() }).closedAutomatically).toBe(false);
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
