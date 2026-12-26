import { parseDay } from '../payroll/pay-lines';
import { byHand, checkIn, checkOut, leave, shift, typed, workDay } from './attendance.testing';
import { extraPeriod } from './extra-days';
import { timesOf } from './extra-time';
import { choice, clockAt, confirmation, daysOf, full, holiday, LATER, on, short, times, usual, view, worked, works, type Given } from './extra.testing';

const week = (hours: number[], first = 10): Given => ({ punches: hours.flatMap((many, n) => (many ? worked(String(first + n).padStart(2, '0'), many) : [])) });
/** Sunday 4 hours, and 8 on each of the six other days. */
const LONG = week([4, 8, 8, 8, 8, 8, 8]);
/** The same with 10 hours on Monday. */
const LONGER = week([4, 10, 8, 8, 8, 8, 8]);
const typedOn = (day: string, from: string, to: string, when = '19 10:00') => ({ [day]: [typed(on(`${day} ${from}`), on(`${day} ${to}`), full(when.split(' ')[0]) + when.slice(2))] });

describe('extra time of a day and of a week', () => {
  it('six days of 8 hours and 4 on the free Sunday: 4 hours of the week, on its Saturday', () => {
    expect(short(LONG)).toEqual(['16 WEEK 240 waits']);
  });

  it('more than 8 hours on single days, and less than 48 in the week', () => {
    expect(short(week([0, 10, 9, 8, 8, 8, 0]))).toEqual(['11 DAY 120 waits', '12 DAY 60 waits']);
  });

  it('both: no hour counts twice', () => {
    expect(short(LONGER)).toEqual(['11 DAY 120 waits', '16 WEEK 240 waits']);
  });

  it('a week has its part once Saturday is over', () => {
    expect(short({ ...LONG, clock: clockAt('16 22:00') })).toEqual([]);
    expect(short({ ...LONG, clock: clockAt('17 00:01') })).toEqual(['16 WEEK 240 waits']);
  });

  it('a day that waits for something gives nothing, and its week neither', () => {
    const outside = { ...LONGER, punches: [...LONGER.punches!.filter(({ time }) => time < on('13 00:00') || time > on('14 00:00')), ...worked('13', 10, { marks: ['OUTSIDE'], place: 'OUTSIDE' })] };
    expect(short(outside)).toEqual(['11 DAY 120 waits']);
    expect(short({ ...LONGER, asked: ['11'] })).toEqual([]);
    expect(short({ ...LONGER, asked: ['13'] })).toEqual(['11 DAY 120 waits']);
  });

  it('somebody who leaves in the week', () => {
    const gone = (from: number) => Object.fromEntries(Array.from({ length: 31 - from }, (_, n) => [String(from + n), workDay(full(String(from + n)), 'NOT_WORKING')]));
    expect(short({ ...week([4, 8, 8, 8, 8, 8, 0]), days: gone(16) })).toEqual([]);
    expect(short({ ...LONG, days: gone(17) })).toEqual(['16 WEEK 240 waits']);
  });

  it('starts with the days of January; the first week also counts its days of December', () => {
    const days = ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '01', '02'];
    const punches = days.flatMap((day, n) => worked(day, [4, 10, 8, 8, 8, 8, 8][n]));
    expect(short({ punches })).toEqual(['02 WEEK 240 waits']);
  });

  it('the hours on a holiday in December are normal hours of the first week: nobody is asked for a choice', () => {
    const days = { '2026-12-28': holiday('2026-12-28') };
    const punches = ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '01', '02'].flatMap((day, n) => worked(day, [4, 8, 8, 8, 8, 8, 8][n]));
    expect(short({ days, punches })).toEqual(['02 WEEK 240 waits']);
    expect(works({ days, punches })).toEqual([]);
  });

  it('counts of a confirmation the newest one, and only while the minutes found are the same', () => {
    const [facts, tenHours] = [{ confirmations: [confirmation('11', 'DAY', 120, 60)] }, week([0, 10])];
    const [{ extra }] = times({ ...tenHours, facts });
    expect(extra).toMatchObject({ date: full('11'), part: 'DAY', found: 120, waits: false, confirmed: { minutes: 60, reason: 'Only this was asked for', by: 'HR person', at: on('20 10:00').toISOString() } });
    const less = { ...tenHours, facts, corrections: typedOn('11', '09:00', '19:30') };
    expect(times(less)[0].extra).toMatchObject({ found: 90, confirmed: null, waits: true });
    expect(times({ ...less, corrections: typedOn('11', '08:00', '19:00') })[0].extra).toMatchObject({ found: 120, confirmed: { minutes: 60 }, waits: false });
    expect(times({ ...less, corrections: typedOn('11', '09:00', '18:00') })).toEqual([]);
    // The older one does not come back behind a newer one.
    const twice = { confirmations: [confirmation('11', 'DAY', 120, 60), confirmation('11', 'DAY', 90, 90, '21 10:00')] };
    expect(times({ ...tenHours, facts: twice })[0].extra).toMatchObject({ found: 120, confirmed: null, waits: true });
    // One of the week says nothing about the day.
    expect(times({ ...week([4, 8, 8, 8, 8, 8, 10]), facts: { confirmations: [confirmation('16', 'WEEK', 240, 240)] } }).map(({ extra: { part, waits } }) => [part, waits])).toEqual([['DAY', true], ['WEEK', false]]);
  });

  it('nothing is found for a manager or somebody whose work is travelling, from the day of the job line on', () => {
    const facts = { jobLines: [{ validFrom: null, legalGroup: null }, { validFrom: parseDay(full('13')), legalGroup: 'MANAGER' as const }] };
    expect(short({ ...LONGER, facts })).toEqual(['11 DAY 120 waits']);
    expect(short({ ...LONGER, facts: { jobLines: [{ validFrom: null, legalGroup: 'TRAVELLING' }] } })).toEqual([]);
    expect(short({ ...LONGER, facts: { jobLines: [{ validFrom: null, legalGroup: 'SUPERVISOR' }] } })).toHaveLength(2);
  });

  it('without a check-in by phone only typed times count', () => {
    const days = { 11: usual('11', { way: 'NOT_NEEDED' }) };
    const punches = worked('11', 10);
    expect(short({ days, punches })).toEqual([]);
    expect(daysOf({ days, punches }).find(({ date }) => date === full('11'))).toMatchObject({ workedMinutes: 600, extraMinutes: 0 });
    expect(short({ days, punches, corrections: typedOn('11', '09:00', '20:00') })).toEqual(['11 DAY 120 waits']);
  });

  it('a day keeps to be asked about while it can be changed', () => {
    expect(short({ ...LONGER, clock: { ...LATER, firstDay: full('12') } })).toEqual(['11 DAY 120', '16 WEEK 240 waits']);
    // What nobody can settle any more does not hold up its week.
    const open = { ...LONGER, punches: LONGER.punches!.map((punch) => (punch.time < on('12 00:00') && punch.time > on('11 00:00') ? { ...punch, marks: ['OUTSIDE' as const], place: 'OUTSIDE' as const } : punch)) };
    expect(short(open)).toEqual([]);
    expect(short({ ...open, clock: { ...LATER, firstDay: full('12') } })).toEqual(['11 DAY 120', '16 WEEK 240 waits']);
  });

  it('has the minutes of a day as the day itself has them', () => {
    const hours = [4, 10, 8, 7, 12, 8.5, 6];
    const all = { ...week(hours), corrections: { ...typedOn('13', '08:00', '21:15'), 15: [byHand('PRESENT', 'PRESENT', `${full('19')} 10:00`)] } };
    const found = new Map(times(all).filter(({ extra }) => extra.part === 'DAY').map(({ extra }) => [extra.date, extra.found]));
    for (const { date, extraMinutes, workedMinutes } of daysOf(all)) {
      expect([date, extraMinutes]).toEqual([date, Math.max(0, workedMinutes - 480)]);
      expect([date, found.get(date) ?? 0]).toEqual([date, extraMinutes]);
    }
    expect(found.size).toBe(4);
  });
});

describe('a result that HR set by hand', () => {
  const said = (...halves: Parameters<typeof byHand>): Given['corrections'] => ({ 11: [byHand(halves[0], halves[1], `${full('19')} 10:00`)] });
  /** With 6 hours on Sunday, and so 56 in the week. */
  const LONGEST = week([6, 10, 8, 8, 8, 8, 8]);

  it.each(['ABSENT', 'UNPAID_LEAVE'] as const)('%s for the whole day: no hour of it counts, whatever the check-ins say', (result) => {
    expect(short({ ...LONGEST, corrections: said(result) })).toEqual([]);
    expect(short({ ...week([8.5, 10, 8, 8, 8, 8, 8]), corrections: said(result) })).toEqual(['10 DAY 30 waits']);
    expect(times({ ...LONGEST, punches: [...LONGEST.punches!, ...worked('22', 9)], corrections: { ...said(result) } }).map(({ extra: { weekMinutes } }) => weekMinutes)).toEqual([540]);
    expect(times({ ...week([8.5, 10, 8]), corrections: said(result) })[0].extra.weekMinutes).toBe(990);
  });

  it('for one half: no extra time of the day, and for the week only what was worked in the half that is left', () => {
    expect(short({ ...LONGEST, corrections: said('PRESENT', 'ABSENT') })).toEqual(['16 WEEK 120 waits']);
    expect(short({ ...LONGEST, corrections: said('UNPAID_LEAVE', 'PRESENT') })).toEqual(['16 WEEK 120 waits']);
    // Less than half of it stays what it was.
    expect(short({ ...week([6, 3, 8, 8, 8, 8, 8]), corrections: said('PRESENT', 'ABSENT') })).toEqual(['16 WEEK 60 waits']);
    // Halves can differ: 4 and 8 hours, and with a late rest 6 and 2.
    const long = { ...week([4, 12, 8, 8, 8, 8, 8]), days: { 11: workDay(full('11'), shift('09:00', '22:00', '13:00', '14:00')) } };
    expect(short({ ...long, corrections: said('PRESENT', 'ABSENT') })).toEqual([]);
    expect(short({ ...long, corrections: said('ABSENT', 'PRESENT') })).toEqual(['16 WEEK 240 waits']);
    const lateRest = { ...week([8, 8, 8, 8, 8, 8, 8]), days: { 11: workDay(full('11'), shift('09:00', '18:00', '15:00', '16:00')) } };
    expect(short({ ...lateRest, corrections: said('PRESENT', 'ABSENT') })).toEqual(['16 WEEK 360 waits']);
    expect(short({ ...lateRest, corrections: said('ABSENT', 'PRESENT') })).toEqual(['16 WEEK 120 waits']);
  });

  it('says nothing about the half on leave: what was worked in it stays', () => {
    // Leave from 14:00 on, and 50 minutes more to hand over.
    const given: Given = { punches: [checkIn(on('11 09:00')), checkOut(on('11 14:50'))], days: { 11: usual('11', { leave: leave(null, 'PAID') }) } };
    const workedOn = (more: Given = {}) => view({ ...given, ...more }).days.get(full('11'))!.worked;
    expect([workedOn(), workedOn({ corrections: said('PRESENT', null) }), workedOn({ corrections: said('ABSENT', null) })]).toEqual([290, 290, 50]);
    // Everything was worked in the half that HR took.
    const morning = { punches: [checkIn(on('11 09:00')), checkOut(on('11 13:00'))] };
    expect([workedOn(morning), workedOn({ ...morning, corrections: said('ABSENT', null) })]).toEqual([240, 0]);
  });

  it('present for the whole day leaves the hours as they are', () => {
    expect(short({ ...LONGER, corrections: said('PRESENT', 'PRESENT') })).toEqual(['11 DAY 120 waits', '16 WEEK 240 waits']);
  });
});

describe('the warnings', () => {
  const warningsOf = (given: Given) => times(given).map(({ extra: { date, part, warnings } }) => `${date.slice(8)} ${part} ${warnings.join(' ')}`.trim());

  it('more than 10 and a half hours on a day', () => {
    expect(warningsOf(week([0, 10.5]))).toEqual(['11 DAY']);
    expect(warningsOf(week([0, 10.5 + 1 / 60]))).toEqual(['11 DAY DAY_TOO_LONG']);
  });

  it('more than 57 hours in the week so far, on every line of the week', () => {
    // 9, 9, 9, 9, 9 and 9 hours, and 3 on Sunday: exactly 57.
    const most = [3, 9, 9, 9, 9, 9, 9];
    expect(times(week(most)).every(({ extra: { warnings, weekMinutes } }) => !warnings.length && weekMinutes === 3420)).toBe(true);
    const lines = times(week([3 + 1 / 60, 9, 9, 9, 9, 9, 9]));
    expect(lines).toHaveLength(7);
    expect(lines.every(({ extra: { warnings } }) => warnings.join() === 'WEEK_TOO_LONG')).toBe(true);
    expect(times({ ...week(most), clock: clockAt('12 23:00') }).map(({ extra: { weekMinutes } }) => weekMinutes)).toEqual([1260, 1260]);
  });

  it('under 18 on the day', () => {
    const facts = (born: string) => ({ facts: { dateOfBirth: parseDay(born) }, days: { 11: usual('11', { way: 'HR_MARKS' }) }, corrections: typedOn('11', '09:00', '19:00') });
    expect(warningsOf(facts('2009-01-12'))).toEqual(['11 DAY UNDER_18']);
    expect(warningsOf(facts('2009-01-11'))).toEqual(['11 DAY']);
  });
});

describe('since when it waits', () => {
  const since = (given: Given) => times(given).map(({ extra: { part }, since: from }) => [part, from]);

  it('a day since the last thing that was heard of it', () => {
    expect(since(week([0, 10]))).toEqual([['DAY', new Date(on('11 20:00').getTime() + 5000)]]);
    expect(since({ ...week([0, 10]), corrections: typedOn('11', '09:00', '20:00', '19 10:00') })).toEqual([['DAY', on('19 10:00')]]);
    const late = week([0, 10]).punches!.map((punch) => ({ ...punch, receivedAt: on('13 08:00') }));
    expect(since({ punches: late })).toEqual([['DAY', on('13 08:00')]]);
  });

  it('later when HR said no to a request for a correction, or the person took it back', () => {
    expect(since({ ...week([0, 10]), answered: { 11: '19 10:00' } })).toEqual([['DAY', on('19 10:00')]]);
    expect(since({ ...LONG, answered: { 13: '19 10:00' } })).toEqual([['WEEK', on('19 10:00')]]);
  });

  it('a week not before the Sunday after it, and later when one of its days was settled later', () => {
    expect(since(LONG)).toEqual([['WEEK', on('17 00:00')]]);
    expect(since({ ...LONG, corrections: typedOn('13', '09:00', '18:00', '19 10:00') })).toEqual([['WEEK', on('19 10:00')]]);
  });
});

describe('a paid holiday in the week', () => {
  const days = { 14: holiday('14') };
  /** The holiday has no rest, so 8 hours are 9 to 5. */
  const all = (hours: number): Given => ({ days, punches: [...week([8, 8, 8, 8, 0, 8, 8]).punches!, ...hoursOnHoliday(hours)] });
  const hoursOnHoliday = (hours: number) => { const [from, to] = worked('14', hours); return [from, { ...to, time: new Date(from.time.getTime() + hours * 3600_000), receivedAt: new Date(from.time.getTime() + hours * 3600_000 + 5000) }]; };

  it('more than 8 hours on it are extra time beside the choice', () => {
    expect(short({ days, punches: hoursOnHoliday(10) })).toEqual(['14 DAY 120 waits']);
    expect(works({ days, punches: hoursOnHoliday(10) }).map(({ work: { waits, workedMinutes } }) => [waits, workedMinutes])).toEqual([[true, 600]]);
  });

  it('the week waits for the choice while it can be made', () => {
    expect(short(all(8))).toEqual([]);
    expect(short({ ...all(8), facts: { choices: [choice('14')] } })).toEqual([]);
    expect(short({ ...all(8), clock: { ...LATER, firstDay: full('15') } })).toEqual([]);
    // 4 more hours on Tuesday are of the day, not of the week.
    expect(short({ ...all(8), punches: [...all(8).punches!.filter(({ time }) => time < on('12 00:00') || time > on('13 00:00')), ...worked('12', 12)], facts: { choices: [choice('14')] } })).toEqual(['12 DAY 240 waits']);
  });

  it('also when the roster has a day off on the holiday', () => {
    const off: Given = { days: { 14: workDay(full('14'), 'OFF') }, planned: { 14: { kind: 'HOLIDAY', holiday: 'Pongal' } } };
    expect(short({ ...all(8), ...off })).toEqual([]);
    expect(short({ ...all(8), ...off, facts: { choices: [choice('14')] } })).toEqual([]);
    expect(short({ ...all(8), ...off, facts: { choices: [choice('14', '13')] } })).toEqual(['16 WEEK 480 waits']);
  });

  it('with another day off the hours of the holiday count in the week', () => {
    const own = { ...days, 17: workDay(full('17'), 'OFF') };
    expect(short({ ...all(8), days: own, facts: { choices: [choice('14', '17')] } })).toEqual(['16 WEEK 480 waits']);
  });
});

describe('everything together', () => {
  /** Simple and always the same. */
  function numbers(seed: number) { let last = seed; return (most: number) => { last = (last * 1_103_515 + 12_345) % 2_147_483_647; return last % (most + 1); }; }

  it('each worked minute is normal, extra or of a holiday with double pay, and the week gives what is over 48 hours', () => {
    const next = numbers(7);
    for (let round = 0; round < 60; round += 1) {
      const minutes = Array.from({ length: 7 }, () => (next(5) === 0 ? 0 : 200 + next(520)));
      const free = next(2) === 0 ? 10 + next(6) : null;
      const isDouble = next(1) === 0;
      const date = (n: number) => String(10 + n);
      const days = Object.fromEntries(minutes.map((_, n) => [date(n), 10 + n === free ? holiday(date(n)) : workDay(full(date(n)), 'OFF')]));
      const punches = minutes.flatMap((many, n) => { if (!many) return []; const [from, to] = worked(date(n), 4); const end = new Date(from.time.getTime() + many * 60_000); return [from, { ...to, time: end, receivedAt: end }]; });
      const choices = free !== null && minutes[free - 10] ? [choice(String(free), isDouble ? null : '20')] : [];
      const found = times({ days, punches, facts: { choices } }).filter(({ extra }) => extra.date >= full('10') && extra.date <= full('16')).map(({ extra }) => extra);
      const dayParts = found.filter(({ part }) => part === 'DAY').reduce((sum, { found: many }) => sum + many, 0);
      const weekPart = found.find(({ part }) => part === 'WEEK')?.found ?? 0;
      const ofHoliday = free !== null && isDouble ? Math.min(480, minutes[free - 10]) : 0;
      const all = minutes.reduce((sum, many) => sum + many, 0);
      expect([round, weekPart]).toEqual([round, Math.max(0, all - 2880 - dayParts - ofHoliday)]);
      const normal = all - dayParts - weekPart - ofHoliday;
      expect(normal).toBeGreaterThanOrEqual(0);
      expect(normal).toBeLessThanOrEqual(2880);
    }
  });

  it('a period is loaded with the whole weeks and the other days beside it', () => {
    expect(extraPeriod(parseDay(full('01')), parseDay(full('31')))).toEqual([parseDay('2026-12-26'), parseDay('2027-02-06')]);
  });

  it('only the days that are asked for are answered', () => {
    expect(timesOf(view(LONGER), { from: full('12'), to: full('15') })).toEqual([]);
    expect(timesOf(view(LONGER), { from: full('12'), to: full('16') })).toHaveLength(1);
  });
});
