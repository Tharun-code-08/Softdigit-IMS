import { at, checkIn, checkOut, dayOf, GENERAL, INDIA, NIGHT, rejected, shift, typed as typedBefore, workDay } from './attendance.testing';
import type { PunchFacts } from './punch';
import { typedInstants, whyNoCorrection, whyNoResult, type TypedTimes } from './typed-times';

const [ALSO_IN, NOT_AFTER, ALSO_OUT, TO_COME] = [
  'Also enter the check-in.',
  'The check-out must be after the check-in.',
  'The check-in must be before the check-out. Also enter the check-out.',
  'This time is still to come. Enter a time that is over.',
];
const [IN, OUT] = [checkIn('24 09:00'), checkOut('24 18:00')];

type What = Parameters<typeof workDay>[1];
/** The instants as the clocks of the zone show them, or the sentence. For HR unless `forHr` is false. By default 24 December at noon of the 26th. */
function typed(what: What, punches: PunchFacts[], times: TypedTimes, { now = '26 12:00', ...more }: Parameters<typeof dayOf>[4] & { now?: string } = {}) {
  const found = typedInstants(dayOf('24', [workDay('23', 'OFF'), workDay('24', what), workDay('25', 'OFF')], punches, now, more), times, { now: at(now), timeZone: INDIA, forHr: more.forHr ?? true });
  return typeof found === 'string' ? found : [found.checkIn, found.checkOut].map((time) => time && new Date(time.getTime() + 330 * 60_000).toISOString().slice(8, 16).replace('T', ' '));
}

describe('a typed check-in', () => {
  it.each<[string, What]>([['a shift', GENERAL], ['a day off', 'OFF'], ['a holiday', 'HOLIDAY'], ['no shift', 'NO_SHIFT']])('%s: on the day itself', (_, what) => {
    for (const time of ['00:00', '09:00', '23:59']) expect(typed(what, [], { checkIn: time })).toEqual([`24 ${time}`, null]);
  });

  it('a shift over midnight: the one nearer to its start', () => {
    const near = (time: string, what = NIGHT) => typed(what, [], { checkIn: time });
    expect(near('22:00')).toEqual(['24 22:00', null]);
    expect(near('21:50')).toEqual(['24 21:50', null]);
    expect(near('00:30')).toEqual(['25 00:30', null]);
    expect(near('09:59')).toEqual(['25 09:59', null]);
    expect(near('10:01')).toEqual(['24 10:01', null]);
    // Both are 12 hours away.
    expect(near('10:00')).toEqual(['24 10:00', null]);
    // A shift until midnight ends on the next day.
    expect(near('01:00', shift('16:00', '00:00'))).toEqual(['25 01:00', null]);
    expect(near('15:50', shift('16:00', '00:00'))).toEqual(['24 15:50', null]);
  });

  it('a shift that starts soon after midnight: also at most 4 hours before it, on the evening before', () => {
    const [atMidnight, atTwo] = [shift('00:00', '08:00'), shift('02:00', '10:00')];
    expect(typed(atMidnight, [], { checkIn: '23:50', checkOut: '08:00' })).toEqual(['23 23:50', '24 08:00']);
    expect(typed(atMidnight, [], { checkIn: '20:00' })).toEqual(['23 20:00', null]);
    expect(typed(atMidnight, [], { checkIn: '19:59' })).toEqual(['24 19:59', null]);
    expect(typed(atTwo, [], { checkIn: '23:50' })).toEqual(['23 23:50', null]);
    expect(typed(atTwo, [], { checkIn: '21:59' })).toEqual(['24 21:59', null]);
    expect(typed(atTwo, [], { checkIn: '02:10' })).toEqual(['24 02:10', null]);
  });

  it('before the check-out of the phone', () => {
    expect(typed(GENERAL, [IN, OUT], { checkIn: '17:59' })).toEqual(['24 17:59', null]);
    expect(typed(GENERAL, [IN, OUT], { checkIn: '18:00' })).toBe(ALSO_OUT);
    expect(typed(GENERAL, [IN, OUT], { checkIn: '19:00' })).toBe(ALSO_OUT);
    expect(typed(GENERAL, [OUT], { checkIn: '19:00' })).toBe(ALSO_OUT);
    expect(typed(GENERAL, [IN, OUT], { checkIn: '19:00', checkOut: '20:00' })).toEqual(['24 19:00', '24 20:00']);
    // The day has no check-out, or none that counts.
    expect(typed(GENERAL, [IN], { checkIn: '19:00' })).toEqual(['24 19:00', null]);
    expect(typed(GENERAL, [IN, checkOut('24 18:00', rejected('25 09:00'))], { checkIn: '19:00' })).toEqual(['24 19:00', null]);
  });
});

describe('a typed check-out', () => {
  it('is the first one after the check-in that counts', () => {
    expect(typed(GENERAL, [IN], { checkOut: '18:00' })).toEqual([null, '24 18:00']);
    expect(typed(GENERAL, [IN], { checkOut: '00:30' })).toEqual([null, '25 00:30']);
    expect(typed(GENERAL, [], { checkIn: '09:25', checkOut: '18:00' })).toEqual(['24 09:25', '24 18:00']);
    // The typed check-in counts, not that of the phone.
    expect(typed('OFF', [IN], { checkIn: '20:00', checkOut: '10:00' })).toEqual(['24 20:00', '25 10:00']);
  });

  it('after a night shift it is on the next day, also after a check-in past midnight', () => {
    expect(typed(NIGHT, [checkIn('24 22:10')], { checkOut: '06:05' })).toEqual([null, '25 06:05']);
    expect(typed(NIGHT, [checkIn('24 21:55')], { checkOut: '23:30' })).toEqual([null, '24 23:30']);
    expect(typed(NIGHT, [checkIn('25 00:30')], { checkOut: '06:00' })).toEqual([null, '25 06:00']);
    expect(typed(NIGHT, [], { checkIn: '00:30', checkOut: '06:00' })).toEqual(['25 00:30', '25 06:00']);
  });

  it('at most 16 hours after the check-in', () => {
    expect(typed(GENERAL, [IN], { checkOut: '01:00' })).toEqual([null, '25 01:00']);
    expect(typed(GENERAL, [IN], { checkOut: '01:01' })).toBe(NOT_AFTER);
    expect(typed(GENERAL, [IN], { checkOut: '08:59' })).toBe(NOT_AFTER);
    expect(typed(GENERAL, [IN], { checkOut: '09:00' })).toBe(NOT_AFTER);
    expect(typed(GENERAL, [IN], { checkOut: '09:01' })).toEqual([null, '24 09:01']);
    expect(typed(GENERAL, [], { checkIn: '18:00', checkOut: '18:00' })).toBe(NOT_AFTER);
  });

  describe('after a second stint', () => {
    const [morning, noon, evening] = [checkIn('24 08:00'), checkOut('24 12:00'), checkIn('24 20:00')];

    it('that is still open: counted from its check-in', () => {
      expect(typed('OFF', [morning, noon, evening], { checkOut: '01:00' })).toEqual([null, '25 01:00']);
      expect(typed('OFF', [morning, noon, evening], { checkOut: '09:00' })).toEqual([null, '25 09:00']);
      expect(typed('OFF', [morning, noon, evening], { checkIn: '08:00', checkOut: '01:00' })).toEqual(['24 08:00', '25 01:00']);
      expect(typed('OFF', [morning, noon, evening], { checkOut: '12:01' })).toEqual([null, '24 12:01']);
    });

    it('that has a check-out: from the first check-in, and from the last one when that is too long ago', () => {
      const all = [morning, noon, evening, checkOut('24 23:00')];
      expect(typed('OFF', all, { checkOut: '01:00' })).toEqual([null, '25 01:00']);
      expect(typed('OFF', all, { checkOut: '09:00' })).toEqual([null, '24 09:00']);
    });

    it('an end that is still to come does not hide the one that is over', () => {
      expect(typed('OFF', [morning, noon, evening], { checkOut: '11:00' }, { now: '24 21:00' })).toEqual([null, '24 11:00']);
      expect(typed('OFF', [morning, noon, evening], { checkOut: '01:00' }, { now: '24 21:00' })).toBe(TO_COME);
    });

    it('a check-out typed before stays when only the check-in is typed now', () => {
      expect(typed('OFF', [morning, noon, evening], { checkIn: '07:50' }, { corrections: [typedBefore(null, '25 01:00')] })).toEqual(['24 07:50', '25 01:00']);
    });
  });

  describe('when somebody came back after the shift without a check-out before', () => {
    const [EARLY, early, night] = [shift('06:00', '14:00'), checkIn('24 06:00'), checkIn('24 22:00')];

    it('ends the work after the last check-in', () => {
      expect(typed(EARLY, [early, night], { checkOut: '06:30' })).toEqual([null, '25 06:30']);
      expect(typed(EARLY, [early, night, checkOut('25 06:00')], { checkOut: '06:30' })).toEqual([null, '25 06:30']);
      expect(typed(GENERAL, [IN, checkIn('24 22:30'), checkOut('25 01:05')], { checkOut: '01:05' })).toEqual([null, '25 01:05']);
    });

    it('also beside a check-in that HR typed before, and too long after that one', () => {
      expect(typed(GENERAL, [IN, checkIn('24 22:30')], { checkOut: '01:30' }, { corrections: [typedBefore('24 08:45', null)] })).toEqual(['24 08:45', '25 01:30']);
      expect(typed(GENERAL, [IN, checkIn('24 22:30')], { checkIn: '08:45', checkOut: '01:30' })).toEqual(['24 08:45', '25 01:30']);
      expect(typed(GENERAL, [IN, checkIn('24 22:30')], { checkIn: '08:45' }, { corrections: [typedBefore(null, '25 01:30')] })).toEqual(['24 08:45', '25 01:30']);
    });

    it('both typed now, and the check-out would hide the later check-in: asks for the last check-out alone', () => {
      const LATER_IN = 'There is a check-in after this check-out. Enter only the last check-out, or reject the later check-in.';
      for (const time of ['06:30', '13:00']) expect(typed(EARLY, [early, night], { checkIn: '06:00', checkOut: time })).toBe(LATER_IN);
      expect(typed(EARLY, [early, night, checkOut('25 06:00')], { checkIn: '06:00', checkOut: '06:30' })).toBe(LATER_IN);
      expect(typed(GENERAL, [IN, checkIn('24 22:30')], { checkIn: '09:00', checkOut: '18:00' })).toBe(LATER_IN);
      // In the app nobody can reject one.
      expect(typed(EARLY, [early, night], { checkIn: '06:00', checkOut: '06:30' }, { forHr: false })).toBe('There is a check-in after this check-out. Enter only the last check-out.');
      // That one alone is taken, also when they were not there in the evening.
      expect(typed(GENERAL, [IN, checkIn('24 22:30')], { checkOut: '18:00' })).toEqual([null, '24 18:00']);
    });

    it('both typed now, and the phone has only the later check-in: asks for the check-in alone', () => {
      const ONLY_IN = 'There is a check-in after this check-out. Enter only the check-in.';
      const back = checkIn('24 22:30');
      for (const forHr of [true, false]) expect(typed(GENERAL, [back], { checkIn: '09:00', checkOut: '18:00' }, { forHr })).toBe(ONLY_IN);
      // One that was rejected does not count.
      expect(typed(GENERAL, [checkIn('24 09:00', rejected('25 09:00')), back], { checkIn: '09:00', checkOut: '18:00' })).toBe(ONLY_IN);
      expect(typed(GENERAL, [back], { checkIn: '09:00' })).toEqual(['24 09:00', null]);
    });

    it('both typed now: taken when no check-in is hidden, or when the later one follows a check-out', () => {
      expect(typed(GENERAL, [IN, checkIn('24 19:00')], { checkIn: '09:00', checkOut: '20:00' })).toEqual(['24 09:00', '24 20:00']);
      expect(typed(GENERAL, [IN, OUT, checkIn('24 22:30')], { checkIn: '09:00', checkOut: '18:30' })).toEqual(['24 09:00', '24 18:30']);
      expect(typed(EARLY, [early, { ...night, ...rejected('25 09:00') }], { checkIn: '06:00', checkOut: '06:30' })).toEqual(['24 06:00', '24 06:30']);
    });
  });

  it('without any check-in that counts: refused', () => {
    expect(typed(GENERAL, [], { checkOut: '18:00' })).toBe(ALSO_IN);
    expect(typed(GENERAL, [OUT], { checkOut: '18:00' })).toBe(ALSO_IN);
    expect(typed(GENERAL, [checkIn('24 09:00', { refused: true })], { checkOut: '18:00' })).toBe(ALSO_IN);
    expect(typed(GENERAL, [checkIn('24 09:00', rejected('24 12:00'))], { checkOut: '18:00' })).toBe(ALSO_IN);
  });
});

it('nothing after now', () => {
  expect(typed(GENERAL, [], { checkIn: '09:00' }, { now: '24 09:00' })).toEqual(['24 09:00', null]);
  expect(typed(GENERAL, [], { checkIn: '09:01' }, { now: '24 09:00' })).toBe(TO_COME);
  expect(typed(GENERAL, [IN], { checkOut: '15:00' }, { now: '24 15:00' })).toEqual([null, '24 15:00']);
  expect(typed(GENERAL, [IN], { checkOut: '15:01' }, { now: '24 15:00' })).toBe(TO_COME);
  // Tomorrow at 05:00 is nearer to the start of the shift.
  expect(typed(NIGHT, [], { checkIn: '05:00' }, { now: '24 23:00' })).toBe(TO_COME);
});

describe('a time that HR typed before', () => {
  const [from, to] = [typedBefore('24 08:30', null), typedBefore(null, '24 19:00')];

  it('stays when only the other one is typed now', () => {
    expect(typed(GENERAL, [checkIn('24 09:25')], { checkOut: '18:00' }, { corrections: [from] })).toEqual(['24 08:30', '24 18:00']);
    expect(typed(GENERAL, [], { checkOut: '18:00' }, { corrections: [from] })).toEqual(['24 08:30', '24 18:00']);
    expect(typed(GENERAL, [IN, OUT], { checkIn: '08:00' }, { corrections: [to] })).toEqual(['24 08:00', '24 19:00']);
  });

  it('goes when it is typed again, or when it was undone', () => {
    expect(typed(GENERAL, [IN], { checkOut: '18:00' }, { corrections: [to] })).toEqual([null, '24 18:00']);
    expect(typed(GENERAL, [checkIn('24 09:25')], { checkOut: '18:00' }, { corrections: [{ ...from, undoneAt: at('25 12:00') }] })).toEqual([null, '24 18:00']);
  });

  it('is not kept when it does not fit any more', () => {
    expect(typed(GENERAL, [IN], { checkIn: '19:00' }, { corrections: [to] })).toBe(ALSO_OUT);
    expect(typed(GENERAL, [IN], { checkIn: '02:59' }, { corrections: [to] })).toBe(ALSO_OUT);
    expect(typed(GENERAL, [IN], { checkIn: '03:00' }, { corrections: [to] })).toEqual(['24 03:00', '24 19:00']);
  });

  it('hides no check-in of the phone', () => {
    expect(typed(GENERAL, [checkIn('24 19:30')], { checkOut: '22:00' }, { corrections: [to] })).toEqual([null, '24 22:00']);
  });
});

describe('when the clocks change', () => {
  const instants = (timeZone: string, date: string, next: string, what: What, times: TypedTimes, ...punches: string[]) => {
    const now = new Date(`${next}T23:00:00Z`);
    const day = dayOf(date, [workDay(date, what), workDay(next, 'OFF')], punches.map((time) => checkIn(new Date(time))), now, { timeZone });
    const found = typedInstants(day, times, { now, timeZone, forHr: true });
    return typeof found === 'string' ? found : [found.checkIn, found.checkOut].map((time) => time && time.toISOString().slice(5, 16));
  };
  const spring = (times: TypedTimes, ...punches: string[]) => instants('Europe/Berlin', '2026-03-28', '2026-03-29', NIGHT, times, ...punches);
  const autumn = (times: TypedTimes, ...punches: string[]) => instants('Europe/Berlin', '2026-10-24', '2026-10-25', NIGHT, times, ...punches);

  it('the times are what the clocks show', () => {
    expect(spring({ checkIn: '22:00', checkOut: '06:00' })).toEqual(['03-28T21:00', '03-29T04:00']);
    expect(autumn({ checkIn: '22:00', checkOut: '06:00' })).toEqual(['10-24T20:00', '10-25T05:00']);
  });

  it('a time that the clocks skip is as much later', () => {
    expect(spring({ checkOut: '02:30' }, '2026-03-28T21:00:00Z')).toEqual([null, '03-29T01:30']);
  });

  it('a time that they show twice: the first one after the check-in', () => {
    expect(autumn({ checkOut: '02:30' }, '2026-10-24T20:00:00Z')).toEqual([null, '10-25T00:30']);
    expect(autumn({ checkOut: '02:30' }, '2026-10-25T00:45:00Z')).toEqual([null, '10-25T01:30']);
    // Checked in when they showed it first: after that is the second time.
    expect(autumn({ checkOut: '02:30' }, '2026-10-25T00:30:00Z')).toEqual([null, '10-25T01:30']);
    const west = (time: string) => instants('America/New_York', '2026-10-31', '2026-11-01', NIGHT, { checkOut: '01:30' }, time);
    expect(west('2026-11-01T02:00:00Z')).toEqual([null, '11-01T05:30']);
    expect(west('2026-11-01T05:40:00Z')).toEqual([null, '11-01T06:30']);
  });

  it('a check-in that they show twice: the first one, and with a night shift the one nearer to its start', () => {
    expect(instants('Europe/Berlin', '2026-10-25', '2026-10-26', shift('03:00', '11:00'), { checkIn: '02:30' })).toEqual(['10-25T00:30', null]);
    expect(autumn({ checkIn: '02:30' })).toEqual(['10-25T00:30', null]);
  });

  it('16 hours are those that passed', () => {
    const late = shift('17:00', '23:00');
    const [before, after] = [['2026-10-24', '2026-10-25'], ['2026-03-28', '2026-03-29']];
    expect(instants('Europe/Berlin', before[0], before[1], late, { checkIn: '17:00', checkOut: '08:00' })).toEqual(['10-24T15:00', '10-25T07:00']);
    expect(instants('Europe/Berlin', before[0], before[1], late, { checkIn: '17:00', checkOut: '08:01' })).toBe(NOT_AFTER);
    expect(instants('Europe/Berlin', after[0], after[1], late, { checkIn: '17:00', checkOut: '10:00' })).toEqual(['03-28T16:00', '03-29T08:00']);
  });
});

describe('which days', () => {
  const range = { firstDay: '2026-11-01', today: '2026-12-24' };
  const why = (date: string, what: What = GENERAL, more: Parameters<typeof workDay>[2] = {}) => whyNoCorrection(dayOf(date, [workDay(date, what, more)], [], '26 12:00'), range);

  it('from the first day of last month to today', () => {
    const outside = 'Choose a day from the first day of last month to today.';
    expect([why('2026-10-31'), why('2026-11-01'), why('2026-12-24'), why('2026-12-25')]).toEqual([outside, null, null, outside]);
    for (const what of ['OFF', 'HOLIDAY', 'NO_SHIFT'] as const) expect(why('2026-12-20', what)).toBeNull();
  });

  it('only days on which the person works here and attendance has started', () => {
    expect(why('2026-12-20', 'NOT_WORKING')).toBe('This person does not work here on this day. Check their first and last working day.');
    expect(why('2026-12-20', GENERAL, { attendance: false })).toBe('Attendance has not started on this day. Check the first day of attendance of the shop.');
  });
});

describe('a result by hand on a day off or a holiday', () => {
  it('absent and unpaid leave are refused, also for one half', () => {
    for (const [kind, name] of [['OFF', 'day off'], ['HOLIDAY', 'holiday']] as const) {
      const sentence = `This is a ${name}, which is never cut from pay. Choose "Present" for both halves, or change the day in the roster.`;
      for (const half of ['ABSENT', 'UNPAID_LEAVE'] as const) {
        expect(whyNoResult({ kind, holiday: null, leave: null }, { first: half, second: half })).toBe(sentence);
        expect(whyNoResult({ kind, holiday: null, leave: null }, { first: 'PRESENT', second: half })).toBe(sentence);
        expect(whyNoResult({ kind, holiday: null, leave: null }, { first: half, second: 'PRESENT' })).toBe(sentence);
      }
      expect(whyNoResult({ kind, holiday: null, leave: null }, { first: 'PRESENT', second: 'PRESENT' })).toBeNull();
    }
  });

  it('also not on a holiday on which they have a shift', () => {
    const day = { kind: 'SHIFT', holiday: 'Pongal', leave: null } as const;
    expect(whyNoResult(day, { first: 'PRESENT', second: 'ABSENT' })).toMatch(/^This is a holiday, which is never cut from pay/);
    expect(whyNoResult(day, { first: 'PRESENT', second: 'PRESENT' })).toBeNull();
  });

  it('every other day takes all of them', () => {
    for (const kind of ['SHIFT', 'NO_SHIFT'] as const) expect(whyNoResult({ kind, holiday: null, leave: null }, { first: 'ABSENT', second: 'UNPAID_LEAVE' })).toBeNull();
  });
});
