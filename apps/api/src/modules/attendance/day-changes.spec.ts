import type { HrChange } from '../employees/hr-history';
import { accepted, at, byHand, checkIn, checkOut, confirmedAt, GENERAL, INDIA, keptAt, NIGHT, rejected, typed, workDay } from './attendance.testing';
import { basisOf, type Correction, type Kept } from './corrections';
import { clockTime, correctDays, correctionChanges, momentAfter, seenOf, undoneChanges, whyNotConfirmed, whyNotKept, type Change, type Clock } from './day-changes';
import { attendanceDays, type AttendanceFacts, type Day } from './day-result';
import type { PersonDays } from './person-days';
import type { PunchFacts } from './punch';
import type { WorkDay } from './punch-days';

const CLOCK: Clock = { now: at('28 12:00'), timeZone: INDIA, firstDay: '2026-11-01', today: '2026-12-28' };
const DAYS = ['18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29'];
type Given = Partial<Pick<AttendanceFacts, 'confirmed'>> & { corrections?: [string, ReturnType<typeof typed>][]; kept?: [string, ReturnType<typeof keptAt>][]; day?: (day: string) => WorkDay; clock?: Clock };

/** Somebody with a shift from 9 to 6 on every day; the days from the 20th to the 27th are asked for. */
function person(punches: PunchFacts[], { confirmed = new Map(), corrections = [], kept = [], day = (date) => workDay(date, GENERAL), clock = CLOCK }: Given = {}): PersonDays {
  const days = DAYS.map(day);
  const lines = new Map<string, Correction[]>();
  for (const [date, line] of corrections) lines.set(date, [...(lines.get(date) ?? []), { basis: basisOf(days.find((one) => one.date === date)!), ...line } as Correction]);
  const facts = { days, punches, confirmed, corrections: lines, kept: new Map(kept.map(([date, line]) => [date, [{ basis: basisOf(days.find((one) => one.date === date)!), ...line } as Kept]])) };
  const daysWith = (all: AttendanceFacts['corrections']) => attendanceDays({ ...facts, corrections: all }, { from: '2026-12-20', to: '2026-12-27', now: clock.now, timeZone: INDIA, forHr: true });
  return { person: {} as PersonDays['person'], facts, days: daysWith(lines), daysWith };
}
const dayOn = ({ days }: PersonDays, date: string): Day => days.find((day) => day.date === date)!;
const BOTH: Change = { kind: 'TIMES', checkIn: '09:00', checkOut: '18:00' };
const absent: Change = { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' };

describe('correctDays', () => {
  it('answers for each day in the order that was asked, and one that cannot be done does not stop the others', () => {
    const theirs = person([], { day: (date) => workDay(date, date === '25' ? 'HOLIDAY' : GENERAL) });
    const { answers, lines } = correctDays(theirs, ['2026-12-26', '2026-12-25', '2026-10-31', '2026-12-24', '2026-12-29'], absent, 'Was away', CLOCK);
    expect(answers.map(({ date, problem, before, after }) => [date, problem ?? null, before?.first ?? null, after?.first ?? null])).toEqual([
      ['2026-12-26', null, 'ABSENT', 'ABSENT'],
      ['2026-12-25', expect.stringContaining('never cut from pay'), 'HOLIDAY', null],
      ['2026-10-31', expect.stringContaining('first day of last month'), null, null],
      ['2026-12-24', null, 'ABSENT', 'ABSENT'],
      ['2026-12-29', expect.stringContaining('first day of last month'), null, null],
    ]);
    expect([...lines.keys()]).toEqual(['2026-12-26', '2026-12-24']);
    expect(answers[0]).toMatchObject({ before: { waitingForHr: true, corrected: null }, after: { waitingForHr: false, corrected: { result: { reason: 'Was away' }, lookAgain: null } } });
  });

  it('stores the instants, what the day is now, and the moment', () => {
    const { lines } = correctDays(person([checkIn('24 09:10')]), ['2026-12-24'], { kind: 'TIMES', checkOut: '18:05' }, 'Forgot', CLOCK);
    expect(lines.get('2026-12-24')).toEqual({
      id: expect.any(String), kind: 'TIMES', checkIn: null, checkOut: at('24 18:05'), reason: 'Forgot', by: null, at: CLOCK.now, undoneAt: null,
      basis: { kind: 'SHIFT', holiday: null, shift: { id: GENERAL.id, starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00' } },
    });
  });

  it('says why a typed time cannot be, and shows the day as it is', () => {
    const [answer] = correctDays(person([]), ['2026-12-24'], { kind: 'TIMES', checkOut: '18:00' }, 'Forgot', CLOCK).answers;
    expect(answer).toMatchObject({ problem: 'Also enter the check-in.', before: { date: '2026-12-24' } });
    expect(answer.after).toBeUndefined();
  });

  it('takes the place of the correction before it, also when both were made in the same moment', () => {
    const before = typed('24 09:00', '24 17:00', '28 12:00');
    const { answers, lines } = correctDays(person([], { corrections: [['2026-12-24', before]] }), ['2026-12-24'], BOTH, 'Again', CLOCK);
    expect(lines.get('2026-12-24')!.at).toEqual(new Date(CLOCK.now.getTime() + 1));
    expect(answers[0].after!.checkOut).toBe(at('24 18:00').toISOString());
  });
});

describe('a day that changed since HR looked', () => {
  const DATE = '2026-12-24';
  const seen = (theirs: PersonDays) => seenOf(theirs, dayOn(theirs, DATE));
  const save = (theirs: PersonDays, saw: string | undefined) => correctDays(theirs, [DATE], absent, 'Was away', CLOCK, new Map(saw ? [[DATE, saw]] : []));
  const came = [checkIn('24 09:00'), checkOut('24 18:00')];

  it('is not corrected: check-ins that came in the meantime would be settled without a look', () => {
    const [before, now] = [person([]), person(came)];
    const { answers: [answer], lines } = save(now, seen(before));
    expect(answer).toMatchObject({ problem: 'This day has changed since you looked. Look at it again.', before: { workedMinutes: 480 } });
    expect(answer.after).toBeUndefined();
    expect(lines.size).toBe(0);
    expect(save(now, seen(now)).lines.size).toBe(1);
    expect(save(now, undefined).lines.size).toBe(1);
  });

  it('is another one after each word of HR, and another shift', () => {
    const theirs = person(came);
    const others = [
      person([came[0]]), person([{ ...came[0], ...accepted('25 09:00') }, came[1]]), person([{ ...came[0], ...rejected('25 09:00') }, came[1]]),
      person(came, { confirmed: new Map([[DATE, confirmedAt('24 18:00', '25 09:00')]]) }),
      person(came, { corrections: [[DATE, byHand('PRESENT')]] }), person(came, { corrections: [[DATE, typed('24 09:00', null)]] }),
      person(came, { day: (date) => workDay(date, NIGHT) }), person(came, { day: (date) => workDay(date, GENERAL, { way: 'HR_MARKS' }) }),
    ].map(seen);
    expect(new Set([seen(theirs), ...others]).size).toBe(1 + others.length);
  });

  it('is another one once HR kept the day, and the same again when that counts no longer', () => {
    const marked = (date: string) => workDay(date, GENERAL, { way: 'HR_MARKS', holiday: 'Pongal' });
    const [before, kept] = [person([], { day: marked }), person([], { day: marked, kept: [[DATE, keptAt()]] })];
    expect(seen(kept)).not.toBe(seen(before));
    expect(save(kept, seen(before)).lines.size).toBe(0);
    const undone = typed('24 09:00', null, '25 11:00', { undoneAt: at('25 12:00') });
    expect(seen(person([], { day: marked, kept: [[DATE, keptAt()]], corrections: [[DATE, undone]] }))).toBe(seen(before));
  });

  it('is the same one when only time has passed, a photo came, or another day changed', () => {
    const night = { ...CLOCK, now: at('24 21:00') };
    expect(seen(person([checkIn('24 09:00', { photo: 'WAITING' })], { clock: night }))).toBe(seen(person([checkIn('24 09:00')])));
    expect(seen(person([...came, checkIn('23 09:00')]))).toBe(seen(person(came)));
    expect(seen(person(came, { corrections: [[DATE, byHand('PRESENT', undefined, '25 10:00', { undoneAt: at('25 11:00') })]] }))).toBe(seen(person(came)));
  });
});

describe('whyNotKept', () => {
  const NOTHING = 'There is nothing to keep on this day. Load the page again.';
  const why = (punches: PunchFacts[], more: Partial<WorkDay>, given: Given = {}) => {
    const theirs = person(punches, { ...given, day: (date) => workDay(date, GENERAL, more) });
    return whyNotKept(dayOn(theirs, '2026-12-24'));
  };
  const [marked, free] = (['HR_MARKS', 'NOT_NEEDED'] as const).map((way) => ({ way, holiday: 'Pongal' }));

  it('a shift on a holiday and nothing that says whether they worked: it can be kept', () => {
    expect(why([], marked)).toBeNull();
    expect(why([], free)).toBeNull();
    // Nobody counts one that was refused or rejected.
    expect(why([checkIn('24 09:00', { refused: true }), checkIn('24 09:10', rejected('25 09:00'))], marked)).toBeNull();
  });

  it('every other day has nothing to keep', () => {
    expect(why([], { way: 'HR_MARKS' })).toBe(NOTHING);
    expect(why([], { holiday: 'Pongal' })).toBe(NOTHING);
    expect(why([], {})).toBe(NOTHING);
    expect(why([checkIn('24 09:00')], marked)).toBe(NOTHING);
    // Kept or settled already, or the shift has not begun.
    expect(why([], marked, { kept: [['2026-12-24', keptAt()]] })).toBe(NOTHING);
    expect(why([], marked, { corrections: [['2026-12-24', byHand('PRESENT')]] })).toBe(NOTHING);
    expect(why([], marked, { clock: { ...CLOCK, now: at('24 08:59') } })).toBe(NOTHING);
    // Half typed: HR completes the times or undoes them first.
    for (const half of [typed('24 09:00', null), typed(null, '24 18:00')]) expect(why([], marked, { corrections: [['2026-12-24', half]] })).toBe(NOTHING);
  });
});

describe('momentAfter', () => {
  const none = { punches: [], confirmed: new Map(), corrections: new Map(), kept: new Map() };

  it('is now, and just after the newest change of HR', () => {
    const now = at('24 12:00');
    const after = (when: string) => new Date(at(when).getTime() + 1);
    expect(momentAfter(none, now)).toEqual(now);
    const old = { punches: [checkIn('24 09:00', accepted('24 11:00'))], confirmed: new Map([['2026-12-23', confirmedAt('23 18:00', '24 11:30')]]), corrections: person([], { corrections: [['2026-12-23', byHand('PRESENT', undefined, '24 10:00')]] }).facts.corrections, kept: person([], { kept: [['2026-12-22', keptAt('24 11:00')]] }).facts.kept };
    expect(momentAfter(old, now)).toEqual(now);
    expect(momentAfter({ ...old, punches: [checkIn('24 09:00', accepted('24 12:00'))] }, now)).toEqual(after('24 12:00'));
    expect(momentAfter({ ...old, confirmed: new Map([['2026-12-23', confirmedAt('23 18:00', '24 12:05')]]) }, now)).toEqual(after('24 12:05'));
    expect(momentAfter({ ...old, corrections: person([], { corrections: [['2026-12-23', byHand('PRESENT', undefined, '24 12:10')]] }).facts.corrections }, now)).toEqual(after('24 12:10'));
    expect(momentAfter({ ...old, kept: person([], { kept: [['2026-12-22', keptAt('24 12:15')]] }).facts.kept }, now)).toEqual(after('24 12:15'));
  });

  it('is not before a check-in that is there already: it settles that one', () => {
    expect(momentAfter({ ...none, punches: [checkIn('24 11:59', { receivedAt: at('24 12:01') })] }, at('24 12:00'))).toEqual(at('24 12:01'));
  });
});

describe('whyNotConfirmed', () => {
  const why = (theirs: PersonDays, date: string, { seen = `${date.slice(8)} 18:00`, alone = false, clock = CLOCK } = {}) => whyNotConfirmed(dayOn(theirs, date), theirs.days, { seen: at(seen), alone }, clock);
  const forgotten = (...days: string[]) => days.map((day) => checkIn(`${day} 09:00`));

  it('takes the automatic time that HR saw, and no other', () => {
    const theirs = person(forgotten('24'));
    expect(why(theirs, '2026-12-24')).toBeNull();
    expect(why(theirs, '2026-12-24', { seen: '24 17:00', alone: true })).toMatch(/^The time is another one now/);
    // A day later than HR saw it.
    expect(why(person(forgotten('24'), { day: (date) => workDay(date, date === '24' ? NIGHT : GENERAL) }), '2026-12-24', { alone: true })).toMatch(/^The time is another one now/);
  });

  it('not once the day has no automatic end any more', () => {
    for (const theirs of [
      person([...forgotten('24'), checkOut('24 18:10')]),
      person(forgotten('24'), { corrections: [['2026-12-24', typed(null, '24 18:05')]] }),
      person([]),
      person(forgotten('24'), { day: (date) => workDay(date, date === '24' ? 'OFF' : GENERAL) }),
    ]) expect(why(theirs, '2026-12-24', { alone: true })).toMatch(/^This day has no automatic end any more/);
    // The last time for the check-out is not over yet.
    const clock = { ...CLOCK, now: at('24 21:00') };
    expect(why(person(forgotten('24'), { clock }), '2026-12-24', { alone: true, clock })).toMatch(/^This day has no automatic end/);
  });

  it('two times to choose from only alone: a check-out after HR confirmed, and one that was refused', () => {
    const late = person([...forgotten('24'), checkOut('24 18:10', { receivedAt: at('26 09:00') })], { confirmed: new Map([['2026-12-24', confirmedAt('24 18:00', '25 09:00')]]) });
    const atTheDoor = person([...forgotten('24'), checkOut('24 17:10', { refused: true })]);
    for (const theirs of [late, atTheDoor]) {
      expect(why(theirs, '2026-12-24')).toBe('There are two times to choose from. Confirm this day alone.');
      expect(why(theirs, '2026-12-24', { alone: true })).toBeNull();
    }
    // HR rejected it, so there is one time again.
    expect(why(person([...forgotten('24'), checkOut('24 17:10', { refused: true, ...rejected('25 09:00') })]), '2026-12-24')).toBeNull();
  });

  it('from the fourth forgotten check-out of the month on only alone, counted by the day', () => {
    const theirs = person(forgotten('20', '21', '23', '24', '26'));
    expect(['2026-12-20', '2026-12-21', '2026-12-23'].map((date) => why(theirs, date))).toEqual([null, null, null]);
    expect(why(theirs, '2026-12-24')).toBe('This person forgot to check out 4 times this month. Confirm this day alone.');
    expect(why(theirs, '2026-12-26')).toBe('This person forgot to check out 5 times this month. Confirm this day alone.');
    expect(why(theirs, '2026-12-26', { alone: true })).toBeNull();
  });
});

describe('the history of a correction', () => {
  const lineOf = (date: string, theirs: PersonDays, change: Change) => correctDays(theirs, [date], change, 'Why', CLOCK).lines.get(date)!;
  const change = (field: string, from: string | null, to: string | null): HrChange => ({ field, from, to });

  it('has the times by the clocks of the company, before and after', () => {
    const theirs = person([checkIn('24 09:10')]);
    const line = lineOf('2026-12-24', theirs, { kind: 'TIMES', checkIn: '09:00', checkOut: '18:00' });
    expect(correctionChanges(line, dayOn(theirs, '2026-12-24'), INDIA)).toEqual([change('checkIn', '2026-12-24 09:10', '2026-12-24 09:00'), change('checkOut', null, '2026-12-24 18:00')]);
    expect(undoneChanges(line, dayOn(theirs, '2026-12-24'), INDIA)).toEqual([change('checkIn', '2026-12-24 09:00', '2026-12-24 09:10'), change('checkOut', '2026-12-24 18:00', null)]);
    expect(correctionChanges(line, null, INDIA)).toEqual([change('checkIn', null, '2026-12-24 09:00'), change('checkOut', null, '2026-12-24 18:00')]);
  });

  it('names only the time that was typed, and no old value that is the same', () => {
    const theirs = person([checkIn('24 09:10'), checkOut('24 18:00')]);
    expect(correctionChanges(lineOf('2026-12-24', theirs, { kind: 'TIMES', checkOut: '18:00' }), dayOn(theirs, '2026-12-24'), INDIA)).toEqual([change('checkOut', null, '2026-12-24 18:00')]);
  });

  it('has both halves of a result', () => {
    const theirs = person([]);
    const line = lineOf('2026-12-24', theirs, { kind: 'RESULT', first: 'PRESENT', second: 'ABSENT' });
    expect(correctionChanges(line, dayOn(theirs, '2026-12-24'), INDIA)).toEqual([change('firstHalf', 'ABSENT', 'PRESENT'), change('secondHalf', null, 'ABSENT')]);
    expect(undoneChanges(line, dayOn(theirs, '2026-12-24'), INDIA)).toEqual([change('firstHalf', 'PRESENT', 'ABSENT'), change('secondHalf', null, 'ABSENT')]);
  });

  it('writes midnight and other time zones as the clocks there show them', () => {
    expect(clockTime('2026-12-24T18:30:00.000Z', INDIA)).toBe('2026-12-25 00:00');
    expect(clockTime('2026-12-24T18:30:00.000Z', 'America/New_York')).toBe('2026-12-24 13:30');
    expect(clockTime(null, INDIA)).toBeNull();
  });
});
