import type { RosterPerson } from '../hr-setup/roster-day';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { accepted, at, checkIn, checkOut, confirmedAt, dayOf, GENERAL, INDIA, keptAt, leave, MAIN, NIGHT, rejected, SECOND, shift, typed, byHand, workDay } from './attendance.testing';
import { attendanceDays, HALVES_WAIT_FROM, spansIn, type Day } from './day-result';
import type { PunchFacts } from './punch';
import { workDays, type WorkDay } from './punch-days';

/** "DONE PRESENT PRESENT waits" */
const short = ({ state, first, second, waitingForHr }: Day) => [state, first, second, waitingForHr && 'waits'].filter(Boolean).join(' ');
const minutes = ({ workedMinutes, lateMinutes, earlyMinutes, extraMinutes }: Day) => ({ worked: workedMinutes, late: lateMinutes, early: earlyMinutes, extra: extraMinutes });
/** An instant as India's clocks show it: "24 18:00". */
const clock = (iso: string | null) => iso && new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(8, 16).replace('T', ' ');
const week = (what: Parameters<typeof workDay>[1], more: Partial<WorkDay> = {}) => ['22', '23', '24', '25', '26'].map((day) => workDay(day, day === '24' ? what : 'OFF', day === '24' ? more : {}));
/** 24 December with this shift or kind, between days off. */
const day = (what: Parameters<typeof workDay>[1], punches: PunchFacts[], now: string | Date, more: Parameters<typeof dayOf>[4] & { day?: Partial<WorkDay> } = {}) => dayOf('24', week(what, more.day), punches, now, more);

const [IN, OUT] = [checkIn('24 09:00'), checkOut('24 18:00')];

describe('the table of the states', () => {
  it('answers every field', () => {
    expect(day({ ...GENERAL, id: 'g', name: 'General', graceMinutes: 5 }, [checkIn('24 09:10'), checkOut('24 18:30')], '24 19:00')).toEqual({
      date: '2026-12-24', state: 'DONE', first: 'PRESENT', second: 'PRESENT', kind: 'SHIFT', holiday: null, shop: MAIN, way: 'PHONE', leave: null, workFrom: '2026-12-24T03:30:00.000Z', workTo: '2026-12-24T12:30:00.000Z',
      shift: { id: 'g', name: 'General', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00' },
      checkIn: '2026-12-24T03:40:00.000Z', checkOut: '2026-12-24T13:00:00.000Z', checkOutUntil: '2026-12-24T16:30:00.000Z', closedAt: null, waitingForHr: false, corrected: null,
      // 9 h 20 less an hour of rest.
      workedMinutes: 500, lateMinutes: 10, earlyMinutes: 0, extraMinutes: 20,
      punches: [expect.objectContaining({ id: 'IN 24 09:10', state: 'COUNTED' }), expect.objectContaining({ id: 'OUT 24 18:30', state: 'COUNTED' })],
    });
  });

  describe('no attendance: it never waits for HR and has no numbers, whatever came in', () => {
    const doubtful = [checkIn('24 09:00', { marks: ['OUTSIDE'] }), checkIn('24 09:05'), OUT];

    it.each<[string, Parameters<typeof workDay>[1], Partial<WorkDay>]>([
      ['not working there', 'NOT_WORKING', {}],
      ['before the first day of the shop', GENERAL, { attendance: false }],
      ['a holiday before the first day of the shop', 'HOLIDAY', { attendance: false }],
      ['no shift before the first day of the shop', 'NO_SHIFT', { attendance: false }],
      ['HR marks, before the first day of the shop', GENERAL, { attendance: false, way: 'HR_MARKS' }],
    ])('%s', (_, what, more) => {
      for (const punches of [[], doubtful]) {
        for (const now of ['23 12:00', '24 12:00', '28 12:00']) {
          const result = day(what, punches, now, { day: more });
          expect(short(result)).toBe('NO_ATTENDANCE');
          expect(minutes(result)).toEqual({ worked: 0, late: 0, early: 0, extra: 0 });
          expect(result).toMatchObject({ checkIn: null, checkOut: null, checkOutUntil: null, closedAt: null });
          expect(result.punches).toHaveLength(punches.length);
        }
      }
    });
  });

  it.each<[Parameters<typeof workDay>[1]]>([['HOLIDAY'], ['OFF'], ['NO_SHIFT'], [GENERAL]])('after today: COMING, until midnight in the time zone of the company', (what) => {
    expect(short(day(what, [], '23 23:59:59.999'))).toBe('COMING');
    expect(short(day(what, [], '24 00:00'))).not.toBe('COMING');
  });

  it.each(['HR_MARKS', 'NOT_NEEDED'] as const)('after today: COMING, also with %s', (way) => {
    expect(short(day(GENERAL, [], '23 23:59:59.999', { day: { way } }))).toBe('COMING');
    expect(short(day('OFF', [], '23 23:59:59.999', { day: { way } }))).toBe('COMING');
  });

  describe.each(['HOLIDAY', 'OFF'] as const)('%s', (kind) => {
    it('nobody came: free, for every way of checking in', () => {
      for (const way of ['PHONE', 'HR_MARKS', 'NOT_NEEDED'] as const) expect(short(day(kind, [], '26 12:00', { day: { way } }))).toBe(`FREE ${kind} ${kind}`);
    });

    it('in and out: done, with the minutes worked, no late and no early', () => {
      const result = day(kind, [checkIn('24 11:00'), checkOut('24 20:30')], '24 20:31');
      expect(short(result)).toBe(`DONE ${kind} ${kind}`);
      expect(minutes(result)).toEqual({ worked: 570, late: 0, early: 0, extra: 90 });
    });

    it('open: working until exactly 12 hours after the check-in, then not complete', () => {
      const until = (now: string) => day(kind, [checkIn('24 11:00')], now);
      expect(short(until('24 11:01'))).toBe('WORKING');
      expect(short(until('24 23:00'))).toBe('WORKING');
      expect(clock(until('24 11:01').checkOutUntil)).toBe('24 23:00');
      expect(until('24 23:00:00.001')).toMatchObject({ state: 'NOT_COMPLETE', first: null, second: null, waitingForHr: true, closedAt: null, workedMinutes: 0 });
    });

    it('only a check-out: not complete', () => {
      expect(short(day(kind, [OUT], '24 18:01'))).toBe('NOT_COMPLETE waits');
    });
  });

  describe('no shift', () => {
    it('nobody came: waits for HR', () => {
      expect(short(day('NO_SHIFT', [], '24 00:00'))).toBe('NO_SHIFT waits');
      expect(short(day('NO_SHIFT', [], '28 00:00'))).toBe('NO_SHIFT waits');
    });

    it('in and out: done, waits for HR, no halves', () => {
      const result = day('NO_SHIFT', [checkIn('24 11:00'), checkOut('24 20:30')], '24 20:31');
      expect(short(result)).toBe('DONE waits');
      expect(minutes(result)).toEqual({ worked: 570, late: 0, early: 0, extra: 90 });
    });

    it('open: working, then not complete', () => {
      expect(short(day('NO_SHIFT', [checkIn('24 11:00')], '24 23:00'))).toBe('WORKING');
      expect(short(day('NO_SHIFT', [checkIn('24 11:00')], '24 23:01'))).toBe('NOT_COMPLETE waits');
    });
  });

  it('HR marks: to be marked, and it waits once the shift has begun', () => {
    const marks = { day: { way: 'HR_MARKS' as const } };
    expect(short(day(GENERAL, [], '24 08:59:59.999', marks))).toBe('TO_BE_MARKED');
    expect(short(day(GENERAL, [], '24 09:00', marks))).toBe('TO_BE_MARKED waits');
    // It never turns absent by itself.
    expect(short(day(GENERAL, [], '2027-02-01 09:00', marks))).toBe('TO_BE_MARKED waits');
  });

  it('HR marks, and the phone still had the old rule: HR sees the check-ins, they decide nothing', () => {
    const old = { marks: ['NOT_BY_PHONE' as const] };
    const result = day(GENERAL, [checkIn('24 08:00', old), checkOut('24 08:30', old)], '24 08:40', { day: { way: 'HR_MARKS' } });
    expect(short(result)).toBe('TO_BE_MARKED waits');
    expect(result).toMatchObject({ checkOutUntil: null, workedMinutes: 30, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0 });
  });

  it('no check-in needed: present from the start of the shift', () => {
    const free = { day: { way: 'NOT_NEEDED' as const } };
    expect(short(day(GENERAL, [], '24 00:00', free))).toBe('STARTS_LATER');
    expect(short(day(GENERAL, [], '24 08:59:59.999', free))).toBe('STARTS_LATER');
    expect(short(day(GENERAL, [], '24 09:00', free))).toBe('DONE PRESENT PRESENT');
    expect(short(day(GENERAL, [], '28 09:00', free))).toBe('DONE PRESENT PRESENT');
  });

  it('no check-in needed, and one that nobody closed: the day is not closed automatically', () => {
    const result = day(GENERAL, [checkIn('24 11:00', { marks: ['NOT_BY_PHONE'] })], '25 12:00', { day: { way: 'NOT_NEEDED' } });
    expect(short(result)).toBe('DONE PRESENT PRESENT waits');
    expect(result).toMatchObject({ closedAt: null, checkOutUntil: null, lateMinutes: 0 });
  });

  describe('a shift, and nobody came', () => {
    it.each([
      ['24 00:00', 'STARTS_LATER'],
      ['24 08:59:59.999', 'STARTS_LATER'],
      ['24 09:00', 'NOT_IN'],
      ['25 23:59:59.999', 'NOT_IN'],
      ['26 00:00', 'DONE ABSENT ABSENT waits'],
    ])('at %s: %s', (now, expected) => {
      const result = day(GENERAL, [], now);
      expect(short(result)).toBe(expected);
      expect(minutes(result)).toEqual({ worked: 0, late: 0, early: 0, extra: 0 });
      expect(clock(result.checkOutUntil)).toBe('24 22:00');
    });

    it('a night shift is absent at the end of the day after the one it started on', () => {
      expect(short(day(NIGHT, [], '24 21:59'))).toBe('STARTS_LATER');
      expect(short(day(NIGHT, [], '25 23:59'))).toBe('NOT_IN');
      expect(short(day(NIGHT, [], '26 00:00'))).toBe('DONE ABSENT ABSENT waits');
    });

    it.each([
      ['24 08:59', 'STARTS_LATER'], ['24 09:00', 'NOT_IN'], ['25 23:59:59.999', 'NOT_IN'], ['26 00:00', 'FREE HOLIDAY HOLIDAY'],
    ])('on a holiday on which somebody was given this shift, at %s: %s', (now, expected) => {
      const result = day(GENERAL, [], now, { day: { holiday: 'Pongal' } });
      expect(short(result)).toBe(expected);
      expect(result).toMatchObject({ holiday: 'Pongal', kind: 'SHIFT' });
    });

    it('a refused or a rejected check-in is nobody', () => {
      expect(short(day(GENERAL, [checkIn('24 09:00', { refused: true, marks: ['OUTSIDE'] })], '24 10:00'))).toBe('NOT_IN');
      expect(short(day(GENERAL, [checkIn('24 09:00', { marks: ['OUTSIDE'], ...rejected('24 12:00') }), checkOut('24 18:00', rejected('24 19:00'))], '26 00:00'))).toBe('DONE ABSENT ABSENT waits');
    });
  });

  describe('a shift, and the last check-in is open', () => {
    it.each([
      ['24 09:01', 'WORKING'],
      ['24 17:59:59.999', 'WORKING'],
      ['24 18:00', 'NOT_CHECKED_OUT'],
      ['24 22:00', 'NOT_CHECKED_OUT'],
      ['24 22:00:00.001', 'DONE PRESENT PRESENT waits'],
    ])('at %s: %s', (now, expected) => {
      const result = day(GENERAL, [IN], now);
      expect(short(result)).toBe(expected);
      expect(result).toMatchObject({ checkOut: null, extraMinutes: 0 });
      expect(clock(result.checkIn)).toBe('24 09:00');
    });

    it('before the shift begins it is working too', () => {
      expect(short(day(GENERAL, [checkIn('24 08:30')], '24 08:31'))).toBe('WORKING');
    });

    it('late shows at once, the time worked only with a check-out', () => {
      expect(minutes(day(GENERAL, [checkIn('24 09:25')], '24 11:00'))).toEqual({ worked: 0, late: 25, early: 0, extra: 0 });
    });
  });

  describe('a shift, and out', () => {
    it('before its end, while it is still going on, such as for lunch: working, and nothing is early yet', () => {
      const lunch = [IN, checkOut('24 13:05')];
      expect(short(day(GENERAL, lunch, '24 17:59:59.999'))).toBe('WORKING');
      expect(minutes(day(GENERAL, lunch, '24 13:30'))).toEqual({ worked: 240, late: 0, early: 0, extra: 0 });
      expect(clock(day(GENERAL, lunch, '24 13:30').checkOut)).toBe('24 13:05');
      expect(short(day(GENERAL, lunch, '24 18:00'))).toBe('DONE PRESENT ABSENT waits');
      expect(minutes(day(GENERAL, lunch, '24 18:00'))).toEqual({ worked: 240, late: 0, early: 240, extra: 0 });
    });

    it('and in again: the check-out is null while the last check-in is open', () => {
      const back = [IN, checkOut('24 13:05'), checkIn('24 14:00')];
      expect(day(GENERAL, back, '24 15:00')).toMatchObject({ state: 'WORKING', checkOut: null, workedMinutes: 240 });
      expect(day(GENERAL, back, '24 18:30')).toMatchObject({ state: 'NOT_CHECKED_OUT', checkOut: null, workedMinutes: 240 });
    });

    it('after its end: done', () => {
      expect(short(day(GENERAL, [IN, OUT], '24 18:00'))).toBe('DONE PRESENT PRESENT');
    });

    it('in and out again before it begins: the day goes on', () => {
      expect(short(day(GENERAL, [checkIn('24 07:00'), checkOut('24 07:30')], '24 07:31'))).toBe('WORKING');
    });
  });

  it('only a check-out: not complete, and it shows', () => {
    const result = day(GENERAL, [OUT], '24 18:01');
    expect(short(result)).toBe('NOT_COMPLETE waits');
    expect(result).toMatchObject({ checkIn: null, closedAt: null, workedMinutes: 0, lateMinutes: 0, earlyMinutes: 0 });
    expect(clock(result.checkOut)).toBe('24 18:00');
    // While the shift goes on, the line for a check-out before its end comes first.
    expect(short(day(GENERAL, [checkOut('24 13:00')], '24 13:30'))).toBe('WORKING waits');
  });

  it('a check-in for a shift that begins soon after midnight shows the evening before', () => {
    const early = shift('02:00', '10:00');
    expect(day(early, [checkIn('23 23:50')], '23 23:55')).toMatchObject({ date: '2026-12-24', state: 'WORKING', first: null, waitingForHr: false });
    expect(short(day(early, [], '23 23:55'))).toBe('COMING');
  });
});

describe('waiting for HR', () => {
  const waits = (punches: PunchFacts[], now = '24 19:00', what: Parameters<typeof workDay>[1] = GENERAL) => day(what, punches, now).waitingForHr;

  it('while a check-in is to check, and no longer when HR has decided', () => {
    const doubtful = checkIn('24 09:00', { marks: ['OUTSIDE'] });
    expect(waits([doubtful, OUT])).toBe(true);
    expect(waits([doubtful], '24 10:00')).toBe(true);
    expect(waits([doubtful, OUT], '24 19:00', 'OFF')).toBe(true);
    expect(waits([{ ...doubtful, ...accepted('24 10:00') }, OUT])).toBe(false);
    // Rejected: what is left is only a check-out.
    expect(short(day(GENERAL, [{ ...doubtful, ...rejected('24 10:00') }, OUT], '24 19:00'))).toBe('NOT_COMPLETE waits');
  });

  it('SENT_LATER is nothing to decide, and a refused check-in neither', () => {
    expect(waits([checkIn('24 09:00', { receivedAt: at('24 12:00') }), OUT])).toBe(false);
    expect(waits([checkIn('24 08:55', { refused: true, marks: ['OUTSIDE'] }), IN, OUT])).toBe(false);
  });

  it('when a second check-in in a row was left out: the first one counts', () => {
    const result = day(GENERAL, [IN, checkIn('24 09:30'), OUT], '24 19:00');
    expect(result).toMatchObject({ state: 'DONE', waitingForHr: true, workedMinutes: 480, lateMinutes: 0 });
    expect(result.punches).toHaveLength(3);
  });

  describe('when somebody came back after the shift without a check-out before', () => {
    const [back, home] = [checkIn('24 22:30'), checkOut('25 01:05')];

    it('the first work ends with the shift, and the time in between is no work', () => {
      const result = day(GENERAL, [IN, back, home], '25 02:00');
      // 9 hours less the rest, and 2 h 35.
      expect(result).toMatchObject({ state: 'DONE', first: 'PRESENT', second: 'PRESENT', waitingForHr: true, closedAt: null, workedMinutes: 480 + 155, earlyMinutes: 0, extraMinutes: 155 });
      expect([clock(result.checkIn), clock(result.checkOut)]).toEqual(['24 09:00', '25 01:05']);
      expect(spansIn(result).map(({ from, to }) => [clock(new Date(from).toISOString()), clock(new Date(to).toISOString())])).toEqual([['24 09:00', '24 18:00'], ['24 22:30', '25 01:05']]);
    });

    it('from the end of the shift on; before it the first check-in goes on', () => {
      const worked = (time: string) => day(GENERAL, [IN, checkIn(`24 ${time}`), checkOut('24 20:00')], '24 20:01').workedMinutes;
      expect([worked('17:59'), worked('18:00'), worked('19:00')]).toEqual([600, 600, 540]);
    });

    it('while they are there: the first work counts, and the day is open', () => {
      expect(day(GENERAL, [IN, back], '24 23:00')).toMatchObject({ state: 'NOT_CHECKED_OUT', workedMinutes: 480, checkOut: null, closedAt: null, waitingForHr: true });
      expect(day(GENERAL, [IN, back], '25 10:31')).toMatchObject({ state: 'NOT_COMPLETE', workedMinutes: 480, waitingForHr: true });
    });

    it('with leave in the second half the work ends where the leave starts', () => {
      expect(day(GENERAL, [IN, back, home], '25 02:00', { day: { leave: leave(null, 'PAID') } })).toMatchObject({ workedMinutes: 240 + 155, waitingForHr: true });
    });

    it('without a shift nothing says when the first work ended: it goes on', () => {
      expect(day('OFF', [IN, checkIn('24 19:00'), checkOut('24 20:00')], '24 20:01')).toMatchObject({ workedMinutes: 660, waitingForHr: true });
    });

    it('with a typed check-in too, and the day waits until HR also types the end or sets the result', () => {
      const withIn = (...more: ReturnType<typeof byHand>[]) => day(GENERAL, [IN, back, home], '26 12:00', { corrections: [typed('24 08:45', null), ...more] });
      // 9 h 15 less the rest, and 2 h 35.
      expect(withIn()).toMatchObject({ workedMinutes: 495 + 155, waitingForHr: true });
      expect(spansIn(withIn())).toHaveLength(2);
      expect(withIn(byHand('PRESENT', 'PRESENT', '25 11:00'))).toMatchObject({ workedMinutes: 650, waitingForHr: false });
      // Typed for the evening alone: what came before it is no work.
      expect(day(GENERAL, [IN, back, home], '26 12:00', { corrections: [typed('24 22:00', null)] })).toMatchObject({ workedMinutes: 185 });
    });

    it('a typed check-out alone ends the second part', () => {
      expect(day(GENERAL, [IN, back], '26 12:00', { corrections: [typed(null, '25 01:00')] })).toMatchObject({ workedMinutes: 480 + 150, waitingForHr: false });
    });

    it('both times typed by HR are the ends of the work, and settle the day', () => {
      const typedBoth = (to: string) => day(GENERAL, [IN, back, home], '26 12:00', { corrections: [typed('24 09:00', to)] });
      expect(typedBoth('24 18:00')).toMatchObject({ workedMinutes: 480, waitingForHr: false });
      expect(typedBoth('25 01:05')).toMatchObject({ workedMinutes: 480 + 155, waitingForHr: false });
      // They never left: HR rejects the check-in in the evening.
      const stayed = [IN, { ...back, ...rejected('25 09:00') }, home];
      expect(day(GENERAL, stayed, '26 12:00', { corrections: [typed('24 09:00', '25 01:05')] })).toMatchObject({ workedMinutes: 965 - 60, waitingForHr: false });
    });
  });

  it('when a second check-out in a row was left out: the first one counts', () => {
    const result = day(GENERAL, [IN, checkOut('24 17:00'), OUT], '24 19:00');
    expect(result).toMatchObject({ state: 'DONE', waitingForHr: true, workedMinutes: 420, earlyMinutes: 60 });
    expect(clock(result.checkOut)).toBe('24 17:00');
  });

  it('when a check-out stands before the first check-in', () => {
    expect(day(GENERAL, [checkOut('24 08:00'), IN, OUT], '24 19:00')).toMatchObject({ state: 'DONE', waitingForHr: true, workedMinutes: 480 });
  });

  it('when the photo does not come', () => {
    const slow = checkIn('24 09:00', { photo: 'WAITING' });
    expect(waits([slow, OUT], '25 09:00')).toBe(false);
    expect(waits([slow, OUT], '25 09:01')).toBe(true);
  });
});

describe('the time worked', () => {
  const worked = (what: Parameters<typeof workDay>[1], ...punches: PunchFacts[]) => day(what, punches, '25 12:00').workedMinutes;

  it('goes from each check-in to the next check-out, without the time away', () => {
    expect(worked(shift('09:00', '18:00'), IN, checkOut('24 11:00'), checkIn('24 11:45'), OUT)).toBe(120 + 375);
  });

  it('takes away only the rest that lies inside', () => {
    expect(worked(GENERAL, IN, OUT)).toBe(480);
    expect(worked(GENERAL, IN, checkOut('24 13:00'), checkIn('24 14:00'), OUT)).toBe(480);
    expect(worked(GENERAL, IN, checkOut('24 13:15'), checkIn('24 13:45'), OUT)).toBe(480);
    expect(worked(GENERAL, IN, checkOut('24 13:20'))).toBe(240);
    expect(worked(GENERAL, IN, checkOut('24 12:00'))).toBe(180);
    expect(worked(GENERAL, checkIn('24 13:30'), OUT)).toBe(240);
    expect(worked(GENERAL, checkIn('24 15:00'), OUT)).toBe(180);
    expect(worked('OFF', IN, OUT)).toBe(540);
  });

  it('counts whole minutes, as the clock shows them', () => {
    expect(worked('OFF', checkIn('24 08:58:59.999'), checkOut('24 18:02:01'))).toBe(544);
    expect(worked('OFF', checkIn('24 09:00:10'), checkOut('24 09:00:50'))).toBe(0);
  });

  it('counts time before and after the shift', () => {
    expect(minutes(day(GENERAL, [checkIn('24 08:00'), checkOut('24 19:30')], '24 20:00'))).toEqual({ worked: 630, late: 0, early: 0, extra: 150 });
  });

  it('extra time begins above 8 hours, not at the end of the shift', () => {
    expect(day(GENERAL, [IN, OUT], '24 19:00').extraMinutes).toBe(0);
    expect(day(GENERAL, [IN, checkOut('24 18:01')], '24 19:00').extraMinutes).toBe(1);
    // 9 hours of work in the shift hold one extra hour.
    expect(day(shift('09:00', '18:00'), [IN, OUT], '24 19:00').extraMinutes).toBe(60);
    expect(day(shift('09:00', '13:00'), [IN, checkOut('24 16:00')], '24 19:00').extraMinutes).toBe(0);
  });

  it('no extra time while the day still goes on', () => {
    expect(minutes(day(shift('08:00', '20:00'), [checkIn('24 08:00'), checkOut('24 17:00')], '24 17:10'))).toEqual({ worked: 540, late: 0, early: 0, extra: 0 });
  });
});

describe('late and early', () => {
  const GRACE = shift('09:00', '18:00', '13:00', '14:00', 10);
  const numbers = (what: ReturnType<typeof shift>, from: string, to: string) => {
    const { lateMinutes, earlyMinutes } = day(what, [checkIn(`24 ${from}`), checkOut(`24 ${to}`)], '24 23:00');
    return [lateMinutes, earlyMinutes];
  };

  it('late starts after the grace minutes, and then counts from the start', () => {
    expect(numbers(GRACE, '09:10', '18:00')).toEqual([0, 0]);
    expect(numbers(GRACE, '09:10:59', '18:00')).toEqual([0, 0]);
    expect(numbers(GRACE, '09:11', '18:00')).toEqual([11, 0]);
    expect(numbers(GENERAL, '09:00:59', '18:00')).toEqual([0, 0]);
    expect(numbers(GENERAL, '09:01', '18:00')).toEqual([1, 0]);
    expect(numbers(GENERAL, '08:30', '18:00')).toEqual([0, 0]);
  });

  it('early is what is missing before the end; there is no grace', () => {
    expect(numbers(GRACE, '09:00', '17:59')).toEqual([0, 1]);
    expect(numbers(GRACE, '09:00', '18:30')).toEqual([0, 0]);
  });

  it('the rest is not missed', () => {
    expect(numbers(GENERAL, '13:30', '18:00')).toEqual([240, 0]);
    expect(numbers(GENERAL, '15:00', '18:00')).toEqual([300, 0]);
    expect(numbers(GENERAL, '09:00', '13:30')).toEqual([0, 240]);
    expect(numbers(GENERAL, '09:00', '12:00')).toEqual([0, 300]);
  });

  it('never more than the shift', () => {
    expect(numbers(GENERAL, '19:00', '20:00')).toEqual([480, 0]);
    expect(numbers(GENERAL, '07:00', '08:00')).toEqual([0, 480]);
  });
});

describe('the two halves', () => {
  const halves = (what: ReturnType<typeof shift>, ...punches: PunchFacts[]) => {
    const { first, second, waitingForHr } = day(what, punches, '25 12:00');
    return [first, second, ...(waitingForHr ? ['waits'] : [])].join(' ');
  };

  it('meet where the rest ends', () => {
    expect(halves(GENERAL, IN, checkOut('24 14:00'))).toBe('PRESENT ABSENT waits');
    expect(halves(GENERAL, IN, checkOut('24 14:01'))).toBe('PRESENT PRESENT');
    expect(halves(GENERAL, checkIn('24 14:00'), OUT)).toBe('ABSENT PRESENT waits');
    // The rest is no work.
    expect(halves(GENERAL, checkIn('24 13:00'), OUT)).toBe('ABSENT PRESENT waits');
    expect(halves(GENERAL, checkIn('24 12:59'), OUT)).toBe('PRESENT PRESENT');
  });

  it('meet where the rest ends, also when that is not near the middle', () => {
    const early = shift('09:00', '18:00', '11:00', '12:00');
    expect(halves(early, IN, checkOut('24 12:00'))).toBe('PRESENT ABSENT waits');
    expect(halves(early, IN, checkOut('24 12:01'))).toBe('PRESENT PRESENT');
    expect(halves(early, checkIn('24 12:00'), OUT)).toBe('ABSENT PRESENT waits');
  });

  it('meet in the middle of a shift without rest', () => {
    const plain = shift('09:00', '18:00');
    expect(halves(plain, IN, checkOut('24 13:30'))).toBe('PRESENT ABSENT waits');
    expect(halves(plain, IN, checkOut('24 13:31'))).toBe('PRESENT PRESENT');
    expect(halves(plain, checkIn('24 13:29'), OUT)).toBe('PRESENT PRESENT');
    expect(halves(plain, checkIn('24 13:30'), OUT)).toBe('ABSENT PRESENT waits');
    expect(halves(NIGHT, checkIn('24 22:00'), checkOut('25 02:00'))).toBe('PRESENT ABSENT waits');
    expect(halves(NIGHT, checkIn('25 02:00'), checkOut('25 06:00'))).toBe('ABSENT PRESENT waits');
  });

  it('one minute is enough: what was missed shows as minutes, not as a lost half', () => {
    const result = day(GENERAL, [checkIn('24 12:59'), checkOut('24 14:01')], '24 19:00');
    expect(result).toMatchObject({ first: 'PRESENT', second: 'PRESENT', waitingForHr: false, workedMinutes: 2, lateMinutes: 239, earlyMinutes: 239 });
  });

  it('the whole working time counts as both when the rest is at the start or the end of the shift', () => {
    const [last, first] = [shift('09:00', '18:00', '17:00', '18:00'), shift('09:00', '18:00', '09:00', '10:00')];
    for (const one of [last, first]) {
      expect(halves(one, IN, OUT)).toBe('PRESENT PRESENT');
      // Closed automatically.
      expect(halves(one, IN)).toBe('PRESENT PRESENT waits');
    }
    expect(halves(last, IN, checkOut('24 17:00'))).toBe('PRESENT PRESENT');
    // They meet in the middle of the time without the rest.
    expect(halves(last, IN, checkOut('24 13:00'))).toBe('PRESENT ABSENT waits');
    expect(halves(last, IN, checkOut('24 13:01'))).toBe('PRESENT PRESENT');
    expect(halves(first, checkIn('24 13:59'), OUT)).toBe('PRESENT PRESENT');
    expect(halves(first, checkIn('24 14:00'), OUT)).toBe('ABSENT PRESENT waits');
  });

  it('work outside the shift is in neither: it hides no half that was missed', () => {
    expect(halves(GENERAL, IN, checkOut('24 13:00'), checkIn('24 18:30'), checkOut('24 19:00'))).toBe('PRESENT ABSENT waits');
    expect(halves(GENERAL, checkIn('24 07:00'), checkOut('24 08:00'), checkIn('24 14:00'), OUT)).toBe('ABSENT PRESENT waits');
    for (const [from, to] of [['07:00', '08:00'], ['19:00', '20:00']]) expect(halves(GENERAL, checkIn(`24 ${from}`), checkOut(`24 ${to}`))).toBe('ABSENT ABSENT waits');
  });

  it('came, but worked in neither half: HR looks at it, as at any day that is absent', () => {
    expect(halves(GENERAL, checkIn('24 13:10'), checkOut('24 13:50'))).toBe('ABSENT ABSENT waits');
  });
});

describe('a night shift', () => {
  const [late, morning] = [checkIn('24 22:10'), checkOut('25 06:05')];

  it('belongs to the day it started, over midnight', () => {
    const result = day(NIGHT, [late, morning], '25 07:00');
    expect(result).toMatchObject({ date: '2026-12-24', state: 'DONE', first: 'PRESENT', second: 'PRESENT', workedMinutes: 475, lateMinutes: 10, earlyMinutes: 0, extraMinutes: 0 });
    expect(short(dayOf('25', week(NIGHT), [late, morning], '25 07:00'))).toBe('FREE OFF OFF');
    expect(short(day(NIGHT, [late], '25 05:59'))).toBe('WORKING');
    expect(short(day(NIGHT, [late], '25 10:00'))).toBe('NOT_CHECKED_OUT');
    expect(clock(day(NIGHT, [late], '25 10:01').closedAt)).toBe('25 06:00');
  });

  it('its check-out arrives before its check-in', () => {
    const between = '25 07:00';
    // Alone the check-out is all there is of the day; with the check-in the day is whole.
    expect(short(day(NIGHT, [morning], between))).toBe('NOT_COMPLETE waits');
    expect(short(day(NIGHT, [morning, { ...late, receivedAt: at('25 08:00') }], '25 08:01'))).toBe('DONE PRESENT PRESENT');
  });

  it('on the night the clocks change the hours are those that passed', () => {
    const night = (date: string, from: string, to: string, what = NIGHT) => {
      const [evening, next] = [parseDay(date), dayAfter(parseDay(date))].map(formatDay);
      const days = [workDay(evening, what), workDay(next, 'OFF')];
      return dayOf(evening, days, [checkIn(new Date(from)), checkOut(new Date(to))], new Date(Date.parse(to) + 60_000), { timeZone: 'Europe/Berlin' });
    };
    const whole = { state: 'DONE', first: 'PRESENT', second: 'PRESENT', lateMinutes: 0, earlyMinutes: 0 };
    expect(night('2026-03-28', '2026-03-28T21:00:00Z', '2026-03-29T04:00:00Z')).toMatchObject({ ...whole, workedMinutes: 420, extraMinutes: 0 });
    expect(night('2026-10-24', '2026-10-24T20:00:00Z', '2026-10-25T05:00:00Z')).toMatchObject({ ...whole, workedMinutes: 540, extraMinutes: 60 });
    // A rest across the change, from 01:30 to 03:30: one hour long in spring, three in autumn.
    const rested = shift('22:00', '06:00', '01:30', '03:30');
    expect(night('2026-03-28', '2026-03-28T21:00:00Z', '2026-03-29T04:00:00Z', rested)).toMatchObject({ ...whole, workedMinutes: 360 });
    expect(night('2026-10-24', '2026-10-24T20:00:00Z', '2026-10-25T05:00:00Z', rested)).toMatchObject({ ...whole, workedMinutes: 360 });
  });

  it('an end that the clocks skip is as much later, also west of Greenwich', () => {
    const late = shift('18:00', '02:30');
    const days = [workDay('2026-03-07', late), workDay('2026-03-08', 'OFF')];
    const result = dayOf('2026-03-07', days, [checkIn(at('2026-03-07 18:00', 'America/New_York'))], new Date('2026-03-08T12:00:00Z'), { timeZone: 'America/New_York' });
    // 03:30 there, 8 and a half hours after the start, as on every other day.
    expect(result).toMatchObject({ closedAt: '2026-03-08T07:30:00.000Z', workedMinutes: 510 });
  });

  it('turns absent at midnight of the company, also on the day the clocks change', () => {
    const days = [workDay('2026-10-24', GENERAL), workDay('2026-10-25', 'OFF')];
    // 26 October begins at 23:00 UTC, an hour later than the days before.
    const state = (now: string) => short(dayOf('2026-10-24', days, [], new Date(now), { timeZone: 'Europe/Berlin' }));
    expect(state('2026-10-25T22:59:59.999Z')).toBe('NOT_IN');
    expect(state('2026-10-25T23:00:00Z')).toBe('DONE ABSENT ABSENT waits');
  });
});

// The plan, 6.2, "Forgotten check-out". Its example: a shift until 6 pm.
describe('a forgotten check-out', () => {
  const CLOSED = { state: 'DONE', first: 'PRESENT', second: 'PRESENT', checkOut: null, workedMinutes: 480, earlyMinutes: 0 };
  const closed = (result: Day) => clock(result.closedAt);

  it('until 10 pm the person can still check out, and the time of the tap counts', () => {
    expect(closed(day(GENERAL, [IN], '24 22:00'))).toBeNull();
    const result = day(GENERAL, [IN, checkOut('24 21:59')], '24 22:01');
    expect(result).toMatchObject({ state: 'DONE', waitingForHr: false, closedAt: null, workedMinutes: 719, extraMinutes: 239 });
  });

  it('after 10 pm the day is closed with 6 pm: present, closed automatically, waiting for HR', () => {
    const result = day(GENERAL, [IN], '24 22:01');
    expect(result).toMatchObject({ ...CLOSED, waitingForHr: true });
    expect(closed(result)).toBe('24 18:00');
  });

  it('also when the check-in comes only later: sent late, or refused and then accepted', () => {
    expect(closed(day(GENERAL, [checkIn('24 09:00', { receivedAt: at('25 11:00') })], '25 11:01'))).toBe('24 18:00');
    const refused = checkIn('24 09:00', { refused: true, marks: ['OUTSIDE'] });
    expect(short(day(GENERAL, [refused], '26 10:00'))).toBe('DONE ABSENT ABSENT waits');
    const result = day(GENERAL, [{ ...refused, ...accepted('26 10:00') }], '26 10:01');
    expect(result).toMatchObject({ ...CLOSED, waitingForHr: true });
    expect(closed(result)).toBe('24 18:00');
  });

  it('a refused check-in accepted later, with its check-out: a whole day', () => {
    const refused = checkIn('24 09:00', { refused: true, marks: ['OUTSIDE'] });
    expect(short(day(GENERAL, [refused, OUT], '24 19:00'))).toBe('NOT_COMPLETE waits');
    expect(short(day(GENERAL, [{ ...refused, ...accepted('26 10:00') }, OUT], '26 10:01'))).toBe('DONE PRESENT PRESENT');
  });

  it('closed after lunch: the time away stays away', () => {
    const result = day(GENERAL, [IN, checkOut('24 12:00'), checkIn('24 15:00')], '24 22:01');
    expect(result).toMatchObject({ state: 'DONE', first: 'PRESENT', second: 'PRESENT', checkOut: null, workedMinutes: 180 + 180 });
    expect(closed(result)).toBe('24 18:00');
  });

  it('the halves come from the time worked: a check-in after the rest', () => {
    expect(day(GENERAL, [checkIn('24 14:30')], '24 22:01')).toMatchObject({ first: 'ABSENT', second: 'PRESENT', lateMinutes: 270, workedMinutes: 210 });
  });

  it('confirmed by HR: nothing waits, and the mark stays', () => {
    const result = day(GENERAL, [IN], '25 12:00', { confirmed: confirmedAt('24 18:00', '25 10:00') });
    expect(result).toMatchObject({ ...CLOSED, waitingForHr: false });
    expect(closed(result)).toBe('24 18:00');
  });

  it('extra minutes stay 0 until HR has confirmed', () => {
    const long = shift('09:00', '19:00');
    expect(day(long, [IN], '25 12:00')).toMatchObject({ workedMinutes: 600, extraMinutes: 0 });
    expect(day(long, [IN], '25 12:00', { confirmed: confirmedAt('24 19:00', '25 10:00') })).toMatchObject({ workedMinutes: 600, extraMinutes: 120 });
    // What else HR has to look at does not make the time unsettled.
    expect(day(long, [checkIn('24 09:00', { marks: ['OUTSIDE'] })], '25 12:00', { confirmed: confirmedAt('24 19:00', '25 10:00') })).toMatchObject({ waitingForHr: true, extraMinutes: 120 });
  });

  describe('left open by the setting of HR', () => {
    const OPEN = { day: { forgotten: 'LEAVE_OPEN' as const } };

    it('goes on as before until the last time for the check-out, then it is not complete and waits for HR', () => {
      expect(short(day(GENERAL, [IN], '24 19:00', OPEN))).toBe('NOT_CHECKED_OUT');
      expect(day(GENERAL, [IN], '24 22:00', OPEN)).toMatchObject({ state: 'NOT_CHECKED_OUT', checkOutUntil: at('24 22:00').toISOString() });
      expect(day(GENERAL, [IN], '24 22:01', OPEN)).toMatchObject({ state: 'NOT_COMPLETE', waitingForHr: true, closedAt: null, first: null, second: null });
      expect(day(GENERAL, [IN, checkOut('24 21:59')], '24 22:01', OPEN)).toMatchObject({ state: 'DONE', waitingForHr: false, workedMinutes: 719 });
    });

    it('a time that HR confirmed stays', () => {
      const result = day(GENERAL, [IN], '25 12:00', { ...OPEN, confirmed: confirmedAt('24 18:00', '25 10:00') });
      expect(result).toMatchObject({ ...CLOSED, waitingForHr: false });
      expect(closed(result)).toBe('24 18:00');
    });

    it('a night shift that began on the day before the setting is still closed', () => {
      const days = [workDay('23', NIGHT), workDay('24', NIGHT, OPEN.day), workDay('25', 'OFF')];
      const result = (date: string) => dayOf(date, days, [checkIn('23 22:00'), checkIn('24 22:00')], '25 12:00');
      expect([result('23').state, closed(result('23'))]).toEqual(['DONE', '24 06:00']);
      expect([short(result('24')), closed(result('24'))]).toEqual(['NOT_COMPLETE waits', null]);
    });
  });

  describe('not closed automatically: not complete after 12 hours, HR enters the time', () => {
    it.each(['OFF', 'HOLIDAY', 'NO_SHIFT'] as const)('%s', (what) => {
      expect(short(day(what, [IN], '24 21:00'))).toBe('WORKING');
      expect(day(what, [IN], '24 21:01')).toMatchObject({ state: 'NOT_COMPLETE', waitingForHr: true, closedAt: null, first: null, second: null });
    });

    it.each(['18:00', '18:30'])('the last check-in at %s, at or after the end of the shift', (time) => {
      const until = `25 0${Number(time.slice(0, 2)) - 12}${time.slice(2)}`;
      const evening = [IN, checkOut('24 17:00'), checkIn(`24 ${time}`)];
      expect(short(day(GENERAL, evening, `24 ${time}:01`))).toBe('NOT_CHECKED_OUT');
      expect(short(day(GENERAL, evening, until))).toBe('NOT_CHECKED_OUT');
      expect(clock(day(GENERAL, evening, until).checkOutUntil)).toBe(until);
      expect(day(GENERAL, evening, `${until}:01`)).toMatchObject({ state: 'NOT_COMPLETE', waitingForHr: true, closedAt: null, first: null, workedMinutes: 420 });
    });

    it('a minute before the end it is', () => {
      expect(closed(day(GENERAL, [checkIn('24 17:59')], '24 22:01'))).toBe('24 18:00');
    });
  });

  it('not closed either when a second check-in at or after the end was left out: the person was still there', () => {
    const second = checkIn('24 18:00');
    expect(short(day(GENERAL, [IN, second], '25 06:00'))).toBe('NOT_CHECKED_OUT waits');
    expect(day(GENERAL, [IN, second], '25 12:00')).toMatchObject({ state: 'NOT_COMPLETE', first: null, closedAt: null, waitingForHr: true });
    expect(closed(day(GENERAL, [IN, { ...second, ...rejected('25 12:00') }], '25 12:01'))).toBe('24 18:00');
    // One before the end changes nothing.
    expect(closed(day(GENERAL, [IN, checkIn('24 17:59')], '25 12:00'))).toBe('24 18:00');
  });

  describe('something new comes in, and HR has not confirmed', () => {
    it('a check-out in time, received late: it counts, nothing is left to confirm', () => {
      const late = checkOut('24 18:20', { receivedAt: at('25 09:00') });
      const result = day(GENERAL, [IN, late], '25 09:01');
      expect(result).toMatchObject({ state: 'DONE', closedAt: null, waitingForHr: false, workedMinutes: 500, extraMinutes: 20 });
      expect(clock(result.checkOut)).toBe('24 18:20');
    });

    it.each<[string, PunchFacts]>([
      ['one that HR must look at', checkOut('24 18:20', { marks: ['OUTSIDE'], receivedAt: at('25 09:00') })],
      ['one that was tapped after the 4 hours', checkOut('24 22:20')],
    ])('%s: it counts and waits for HR; rejected, the day is closed again', (_, doubtful) => {
      const result = day(GENERAL, [IN, doubtful], '25 09:01');
      expect(result).toMatchObject({ state: 'DONE', closedAt: null, waitingForHr: true, checkOut: doubtful.time.toISOString() });
      expect(result.punches[1].state).toBe('TO_CHECK');
      expect(short(day(GENERAL, [IN, { ...doubtful, ...accepted('25 10:00') }], '25 10:01'))).toBe('DONE PRESENT PRESENT');
      const again = day(GENERAL, [IN, { ...doubtful, ...rejected('25 10:00') }], '25 10:01');
      expect(again).toMatchObject({ ...CLOSED, waitingForHr: true });
      expect(closed(again)).toBe('24 18:00');
      expect(short(day(GENERAL, [IN, { ...doubtful, ...rejected('25 10:00') }], '25 10:01', { confirmed: confirmedAt('24 18:00', '25 10:00') }))).toBe('DONE PRESENT PRESENT');
    });

    it('one that was refused: the day stays closed and waits; accepted, it counts', () => {
      const refused = checkOut('24 18:20', { refused: true, marks: ['OUTSIDE'] });
      expect(day(GENERAL, [IN, refused], '25 09:01')).toMatchObject({ ...CLOSED, waitingForHr: true });
      expect(day(GENERAL, [IN, { ...refused, ...accepted('25 10:00') }], '25 10:01')).toMatchObject({ closedAt: null, waitingForHr: false, workedMinutes: 500 });
    });

    it('another shift: the time is worked out again', () => {
      expect(closed(day(shift('09:00', '17:00'), [IN], '25 09:00'))).toBe('24 17:00');
      expect(closed(day(shift('09:00', '19:00'), [IN], '25 09:00'))).toBe('24 19:00');
    });

    it('now a day off, a holiday or no shift: the automatic time goes', () => {
      for (const what of ['OFF', 'HOLIDAY', 'NO_SHIFT'] as const) expect(day(what, [IN], '25 09:00')).toMatchObject({ state: 'NOT_COMPLETE', closedAt: null, waitingForHr: true });
    });

    it('AFTER_TIME goes away when the shift changes so that the check-out was in time', () => {
      const late = checkOut('24 22:30');
      expect(day(GENERAL, [IN, late], '25 09:00').punches[1]).toMatchObject({ state: 'TO_CHECK', marks: ['AFTER_TIME'] });
      const result = day(shift('09:00', '19:00'), [IN, late], '25 09:00');
      expect(result.punches[1]).toMatchObject({ state: 'COUNTED', marks: [] });
      expect(result.waitingForHr).toBe(false);
    });
  });

  describe('something new comes in, and HR has already confirmed', () => {
    const confirmed = confirmedAt('24 18:00', '25 10:00');
    const received = (when: string, more: Partial<PunchFacts> = {}) => checkOut('24 18:20', { receivedAt: at(when), ...more });

    it('a check-out: both times stand there, HR chooses, and the confirmed one counts for now', () => {
      for (const real of [received('25 10:00:00.001'), received('25 11:00', { marks: ['OUTSIDE'] }), checkOut('24 22:20', { receivedAt: at('25 11:00') })]) {
        const result = day(GENERAL, [IN, real], '25 12:00', { confirmed });
        expect(result).toMatchObject({ ...CLOSED, checkOut: real.time.toISOString(), waitingForHr: true, extraMinutes: 0 });
        expect(closed(result)).toBe('24 18:00');
      }
    });

    it('a check-out received at the very moment HR confirmed was there already', () => {
      expect(day(GENERAL, [IN, received('25 10:00')], '25 12:00', { confirmed })).toMatchObject({ ...CLOSED, checkOut: at('24 18:20').toISOString(), waitingForHr: false });
    });

    it('HR accepts the check-out after that: it counts', () => {
      const result = day(GENERAL, [IN, received('25 11:00', accepted('25 13:00'))], '25 14:00', { confirmed });
      expect(result).toMatchObject({ closedAt: null, waitingForHr: false, workedMinutes: 500, extraMinutes: 20 });
    });

    it('HR confirms again, or rejects the check-out: the automatic time counts and nothing waits', () => {
      const again = day(GENERAL, [IN, received('25 11:00')], '25 14:00', { confirmed: confirmedAt('24 18:00', '25 13:00') });
      expect(again).toMatchObject({ ...CLOSED, checkOut: at('24 18:20').toISOString(), waitingForHr: false });
      expect(closed(again)).toBe('24 18:00');
      const without = day(GENERAL, [IN, received('25 11:00', rejected('25 13:00'))], '25 14:00', { confirmed });
      expect(without).toMatchObject({ ...CLOSED, waitingForHr: false });
      expect(closed(without)).toBe('24 18:00');
    });

    it('a refused check-out: HR looks again', () => {
      const refused = { refused: true, marks: ['OUTSIDE' as const] };
      expect(day(GENERAL, [IN, received('25 11:00', refused)], '25 12:00', { confirmed })).toMatchObject({ ...CLOSED, waitingForHr: true });
      // HR knew this one when confirming.
      expect(day(GENERAL, [IN, received('24 18:21', refused)], '25 12:00', { confirmed })).toMatchObject({ ...CLOSED, waitingForHr: false });
      expect(day(GENERAL, [IN, received('25 11:00', { ...refused, ...rejected('25 13:00') })], '25 14:00', { confirmed })).toMatchObject({ ...CLOSED, waitingForHr: false });
    });

    it('HR then rejects the last check-in: the confirmed time goes too, and HR looks', () => {
      const back = checkIn('24 14:00', { marks: ['OUTSIDE'], ...rejected('25 11:00') });
      const punches = [IN, checkOut('24 13:00'), back];
      const without = { state: 'DONE', first: 'PRESENT', second: 'ABSENT', closedAt: null, checkOut: at('24 13:00').toISOString(), workedMinutes: 240, earlyMinutes: 240, waitingForHr: true };
      expect(day(GENERAL, punches, '25 12:00', { confirmed })).toMatchObject(without);
      // Also when the check-out came between the two.
      expect(day(GENERAL, [IN, checkOut('24 13:00', { receivedAt: at('25 10:30') }), back], '25 12:00', { confirmed })).toMatchObject(without);
      expect(day(GENERAL, punches, '25 14:00', { confirmed: confirmedAt('24 18:00', '25 13:00') })).toMatchObject({ ...CLOSED, checkOut: at('24 13:00').toISOString(), waitingForHr: false });
      const chosen = [IN, checkOut('24 13:00', accepted('25 13:00')), back];
      // The end is settled. What is left is the half that was missed.
      expect(day(GENERAL, chosen, '25 14:00', { confirmed, forHr: true })).toMatchObject({ closedAt: null, endOpen: false, waitingForHr: true, first: 'PRESENT', second: 'ABSENT', workedMinutes: 240 });
    });

    it('HR rejects a check-in that came only after that: the confirmed time was not for it, and stays', () => {
      const back = checkIn('24 14:00', { receivedAt: at('25 10:30'), ...rejected('25 11:00') });
      expect(day(GENERAL, [IN, checkOut('24 13:00'), back], '25 12:00', { confirmed })).toMatchObject({ ...CLOSED, checkOut: at('24 13:00').toISOString(), waitingForHr: false });
    });

    it('a check-out that comes after HR rejected the last check-in: HR chooses', () => {
      const back = checkIn('24 14:00', rejected('25 11:00'));
      expect(day(GENERAL, [IN, checkOut('24 13:00', { receivedAt: at('25 11:30') }), back], '25 12:00', { confirmed })).toMatchObject({ ...CLOSED, checkOut: at('24 13:00').toISOString(), waitingForHr: true });
    });

    it('another shift with another end: the new time, and HR confirms again', () => {
      const result = day(shift('09:00', '19:00', '13:00', '14:00'), [IN], '25 12:00', { confirmed });
      expect(result).toMatchObject({ state: 'DONE', waitingForHr: true, workedMinutes: 540, extraMinutes: 0 });
      expect(closed(result)).toBe('24 19:00');
      // The same end: what HR confirmed still holds.
      expect(day(shift('10:00', '18:00'), [IN], '25 12:00', { confirmed }).waitingForHr).toBe(false);
    });

    it('another end, and a check-out that came: nobody confirmed the new time, so the check-out counts, and HR looks', () => {
      const result = day(shift('09:00', '19:00', '13:00', '14:00'), [IN, received('25 11:00')], '25 12:00', { confirmed });
      expect(result).toMatchObject({ state: 'DONE', closedAt: null, waitingForHr: true, workedMinutes: 500, extraMinutes: 0 });
    });

    it('now a day off: the automatic time goes', () => {
      expect(day('OFF', [IN], '25 12:00', { confirmed })).toMatchObject({ state: 'NOT_COMPLETE', closedAt: null, waitingForHr: true });
    });

    it('only the way out for lunch and back arrives late: the end is the same', () => {
      const lunch = [checkOut('24 13:00', { receivedAt: at('25 11:00') }), checkIn('24 14:00', { receivedAt: at('25 11:00') })];
      expect(day(GENERAL, [IN, ...lunch], '25 12:00', { confirmed })).toMatchObject({ ...CLOSED, waitingForHr: false });
    });
  });
});

describe('one half that was missed', () => {
  const lunch = [IN, checkOut('24 14:00')];

  it('waits until HR has set a result, also after HR typed the times', () => {
    expect(short(day(GENERAL, lunch, '24 18:00'))).toBe('DONE PRESENT ABSENT waits');
    expect(short(day(GENERAL, lunch, '25 12:00', { corrections: [byHand('PRESENT', 'ABSENT')] }))).toBe('DONE PRESENT ABSENT');
    expect(short(day(GENERAL, [], '25 12:00', { corrections: [typed('24 14:00', '24 18:00')] }))).toBe('DONE ABSENT PRESENT waits');
  });

  it('waits from the first day that could still be changed when this came', () => {
    const before = formatDay(new Date(parseDay(HALVES_WAIT_FROM).getTime() - 24 * 3600_000));
    const on = (date: string, way: WorkDay['way'] = 'PHONE', punches: PunchFacts[] = [], holiday: string | null = null) =>
      short(dayOf(date, [workDay(date, GENERAL, { way, holiday })], punches, '2027-01-05 12:00'));
    const half = (date: string) => on(date, 'PHONE', [checkIn(at(`${date} 09:00`)), checkOut(at(`${date} 14:00`))]);
    expect([half(before), half(HALVES_WAIT_FROM)]).toEqual(['DONE PRESENT ABSENT', 'DONE PRESENT ABSENT waits']);
    // A whole day waited before too.
    expect([on(before), on(HALVES_WAIT_FROM)]).toEqual(['DONE ABSENT ABSENT waits', 'DONE ABSENT ABSENT waits']);
    expect([before, HALVES_WAIT_FROM].map((date) => on(date, 'NOT_NEEDED', [], 'Pongal'))).toEqual(['DONE PRESENT PRESENT', 'TO_BE_MARKED HOLIDAY HOLIDAY waits']);
    expect([before, HALVES_WAIT_FROM].map((date) => on(date, 'HR_MARKS', [], 'Pongal'))).toEqual(['TO_BE_MARKED HOLIDAY HOLIDAY waits', 'TO_BE_MARKED HOLIDAY HOLIDAY waits']);
    expect([before, HALVES_WAIT_FROM].map((date) => on(date, 'PHONE', [], 'Pongal'))).toEqual(['FREE HOLIDAY HOLIDAY', 'FREE HOLIDAY HOLIDAY']);
  });
});

describe('a shift on a holiday stays a holiday', () => {
  const holiday = { holiday: 'Pongal' };

  it.each<[string, PunchFacts[], number, boolean]>([
    ['half the day', [IN, checkOut('24 14:00')], 240, false],
    ['the whole day', [IN, OUT], 480, false],
    ['only outside the shift', [checkIn('24 19:00'), checkOut('24 20:00')], 60, false],
    ['without a check-out: closed with the end of the shift, until HR confirms', [IN], 480, true],
  ])('somebody worked %s', (_, punches, worked, waits) => {
    const result = day(GENERAL, punches, '24 22:01', { day: holiday });
    expect(short(result)).toBe(`DONE HOLIDAY HOLIDAY${waits ? ' waits' : ''}`);
    expect(result.workedMinutes).toBe(worked);
  });

  it.each(['HR_MARKS', 'NOT_NEEDED'] as const)('%s: HR says whether they worked, once the shift has begun', (way) => {
    const on = (now: string, more: Parameters<typeof day>[3] = {}) => day(GENERAL, [], now, { ...more, day: { ...holiday, way } });
    expect(short(on('23 12:00'))).toBe('COMING');
    expect(short(on('24 08:59'))).toBe('TO_BE_MARKED HOLIDAY HOLIDAY');
    expect(short(on('24 09:00'))).toBe('TO_BE_MARKED HOLIDAY HOLIDAY waits');
    expect(short(on('26 12:00', { kept: [keptAt()] }))).toBe('FREE HOLIDAY HOLIDAY');
    const worked = on('26 12:00', { corrections: [typed('24 09:00', '24 18:00')] });
    expect(short(worked)).toBe('DONE HOLIDAY HOLIDAY');
    expect(worked.workedMinutes).toBe(480);
  });

  it('a night shift waits from its begin on, also after midnight, and can be kept', () => {
    const on = (now: string, more: Parameters<typeof day>[3] = {}) => day(NIGHT, [], now, { ...more, day: { ...holiday, way: 'HR_MARKS' } });
    expect(short(on('24 21:59'))).toBe('TO_BE_MARKED HOLIDAY HOLIDAY');
    expect(short(on('24 22:00'))).toBe('TO_BE_MARKED HOLIDAY HOLIDAY waits');
    expect(short(on('25 03:00'))).toBe('TO_BE_MARKED HOLIDAY HOLIDAY waits');
    expect(short(on('26 12:00', { kept: [keptAt()] }))).toBe('FREE HOLIDAY HOLIDAY');
  });
});

describe('a day that HR kept as it is', () => {
  const marked = { holiday: 'Pongal', way: 'HR_MARKS' as const };
  const kept = (punches: PunchFacts[] = [], more: Parameters<typeof day>[3] = {}, now = '27 12:00') => day(GENERAL, punches, now, { forHr: true, kept: [keptAt()], ...more, day: { ...marked, ...more.day } });
  const WAITS = 'TO_BE_MARKED HOLIDAY HOLIDAY waits';

  it('says why, who and when, and only to HR', () => {
    expect(kept().kept).toEqual({ reason: 'Nobody worked', by: 'HR person', at: at('25 10:00').toISOString() });
    expect(kept([], { forHr: false })).not.toHaveProperty('kept');
    expect(kept([], { kept: [] }).kept).toBeNull();
    // The newest one, in whatever order they are read.
    const lines = [keptAt('26 10:00', { reason: 'Again' }), keptAt()];
    for (const both of [lines, [...lines].reverse()]) expect(kept([], { kept: both }).kept).toMatchObject({ reason: 'Again' });
  });

  it('stays while only time passes, and with what was there before', () => {
    expect(short(kept([], {}, '2027-01-20 12:00'))).toBe('FREE HOLIDAY HOLIDAY');
    const old = checkIn('24 09:00', { refused: true });
    expect(kept([old]).kept).not.toBeNull();
    expect(kept([{ ...old, ...rejected('26 09:00') }]).kept).not.toBeNull();
    expect(kept([], { corrections: [typed('24 09:00', '24 18:00', '25 09:00', { undoneAt: at('25 09:30') })] }).kept).not.toBeNull();
  });

  it.each<[string, () => Day]>([
    ['a check-in arrives', () => kept([checkIn('24 09:00', { receivedAt: at('25 10:00:00.001') })])],
    ['HR accepts one that was refused', () => kept([checkIn('24 09:00', { refused: true, ...accepted('26 09:00') })])],
    ['HR types times', () => kept([], { corrections: [typed('24 09:00', '24 18:00', '26 09:00')] })],
    ['HR undoes times typed after it', () => kept([], { corrections: [typed('24 09:00', '24 18:00', '26 09:00', { undoneAt: at('26 09:30') })] })],
    ['HR undoes times typed before it', () => kept([], { corrections: [typed('24 09:00', '24 18:00', '25 09:00', { undoneAt: at('26 09:30') })] })],
    ['the shift is another one', () => kept([], { kept: [keptAt('25 10:00', { basis: { kind: 'SHIFT', holiday: 'Pongal', shift: { id: 'x', starts: '10:00', ends: '18:00', restFrom: null, restTo: null } } })] })],
    ['it was no holiday then', () => kept([], { kept: [keptAt('25 10:00', { basis: { kind: 'SHIFT', holiday: null, shift: { id: GENERAL.id, starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00' } } })] })],
  ])('counts no longer once %s', (_, make) => {
    expect(make().kept).toBeNull();
  });

  it('then waits again, until HR settles it', () => {
    expect(short(kept([checkIn('24 09:00', { receivedAt: at('26 08:00') })]))).toBe(WAITS);
    expect(short(kept([], { corrections: [typed('24 09:00', '24 18:00', '26 09:00', { undoneAt: at('26 09:30') })] }))).toBe(WAITS);
    expect(short(kept([], { corrections: [byHand('PRESENT', 'PRESENT', '26 09:00')] }))).toBe('DONE PRESENT PRESENT');
  });
});

describe('the shop of the day', () => {
  const shopOf = (...punches: PunchFacts[]) => day(GENERAL, punches, '24 19:00').shop;

  it('is where the person worked, else the home shop', () => {
    expect(shopOf()).toEqual(MAIN);
    expect(shopOf(checkIn('24 09:00', { shop: SECOND }), OUT)).toEqual(SECOND);
    expect(shopOf(checkIn('24 09:00', { shop: SECOND, place: 'OUTSIDE' }))).toEqual(MAIN);
    expect(shopOf(checkIn('24 09:00', { shop: null, place: 'UNKNOWN' }), checkOut('24 18:00', { shop: SECOND }))).toEqual(SECOND);
    expect(shopOf(checkIn('24 08:50', { shop: SECOND, refused: true }), IN)).toEqual(MAIN);
    expect(day(GENERAL, [], '24 19:00', { day: { shop: null } }).shop).toBeNull();
  });
});

it('distances are for HR; the person sees them only when refused', () => {
  const punches = [checkIn('24 08:50', { refused: true }), IN];
  expect(day(GENERAL, punches, '24 10:00').punches.map(({ distance }) => distance)).toEqual([12, null]);
  expect(day(GENERAL, punches, '24 10:00', { forHr: true }).punches.map(({ distance }) => distance)).toEqual([12, 12]);
});

it('two shops with different first days, and a move between them', () => {
  const hours = { starts: 9 * 60, ends: 18 * 60, restFrom: null, restTo: null, graceMinutes: 0 };
  const MORNING = { id: 'morning', name: 'Morning', versions: [{ validFrom: null, ...hours }] };
  const person: RosterPerson = {
    joiningDate: null, exitDate: parseDay('2026-12-26'), status: 'EXITED', isActive: true,
    homeShops: [{ validFrom: null, shopId: 'main' }, { validFrom: parseDay('2026-12-23'), shopId: 'second' }],
    usual: [{ id: 'u', validFrom: parseDay('2026-01-01'), shift: MORNING, weeklyOffs: [] }], days: [],
  };
  const shops = [{ ...MAIN, attendanceFrom: parseDay('2026-12-22') }, { ...SECOND, attendanceFrom: parseDay('2026-12-25') }];
  const days = workDays({ person, holidays: [], shifts: [MORNING], shops, rules: [], dateOfBirth: null, settings: [], leave: new Map() }, parseDay('2026-12-19'), parseDay('2026-12-29'));
  const results = attendanceDays({ days, punches: [], confirmed: new Map(), corrections: new Map(), kept: new Map() }, { from: '2026-12-21', to: '2026-12-27', now: at('31 12:00'), timeZone: INDIA, forHr: false });
  expect(results.map((one) => `${one.date.slice(8)} ${short(one)}`)).toEqual([
    '21 NO_ATTENDANCE', '22 DONE ABSENT ABSENT waits', '23 NO_ATTENDANCE', '24 NO_ATTENDANCE', '25 DONE ABSENT ABSENT waits', '26 DONE ABSENT ABSENT waits', '27 NO_ATTENDANCE',
  ]);
});

it('a night shift on the last working day keeps the check-out of the morning after', () => {
  const days = [workDay('24', NIGHT), workDay('25', 'NOT_WORKING')];
  expect(short(dayOf('24', days, [checkIn('24 22:00'), checkOut('25 06:00')], '25 07:00'))).toBe('DONE PRESENT PRESENT');
});

describe('for many days and check-ins at random', () => {
  // The same numbers at every run.
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const KINDS = [GENERAL, NIGHT, shift('00:00', '08:00'), shift('14:00', '23:00'), shift('20:00', '04:00', '00:00', '00:30'), 'OFF', 'HOLIDAY', 'NO_SHIFT'] as const;
  const dates = Array.from({ length: 24 }, (_, index) => formatDay(new Date(Date.UTC(2026, 11, 1 + index))));
  const start = Date.parse('2026-12-01T00:00:00Z');
  const ask = (days: WorkDay[], punches: PunchFacts[], from: string, to: string) =>
    attendanceDays({ days, punches, confirmed: new Map(), corrections: new Map(), kept: new Map() }, { from, to, now: at('2027-01-05 12:00'), timeZone: INDIA, forHr: true });

  it.each(Array.from({ length: 40 }, (_, run) => run))('run %i: the order of arrival and the range asked for change no day', () => {
    const days = dates.map((date) => workDay(date, KINDS[random(KINDS.length)]));
    const punches = Array.from({ length: 60 }, (_, index) => {
      const make = random(2) ? checkIn : checkOut;
      return make(new Date(start + random(24 * 24 * 60) * 60_000), { id: `p${index}`, refused: random(6) === 0 });
    });
    const [from, to] = [dates[3], dates[20]];
    const whole = ask(days, punches, from, to);
    expect(whole).toHaveLength(18);
    expect(ask(days, [...punches].sort(() => random(3) - 1), from, to)).toEqual(whole);
    for (const [index, date] of dates.slice(3, 21).entries()) {
      // Each day alone, with only what lies within two days of it.
      const near = dates.slice(index + 1, index + 6);
      const [first, last] = [at(`${near[0]} 00:00`), at(`${near[4]} 23:59:59.999`)];
      expect(ask(days.filter((one) => near.includes(one.date)), punches.filter(({ time }) => time >= first && time <= last), date, date)).toEqual([whole[index]]);
    }
  });
});
