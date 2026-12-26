import { accepted, at, byHand, checkIn, checkOut, confirmedAt, GENERAL, INDIA, NIGHT, rejected, typed, workDay } from './attendance.testing';
import { basisOf, type Correction } from './corrections';
import type { Clock } from './day-changes';
import { isWaiting } from './day-counts';
import { attendanceDays, type AttendanceFacts } from './day-result';
import type { PunchFacts } from './punch';
import type { WorkDay } from './punch-days';
import { waitingDays } from './waiting';

const CLOCK: Clock = { now: at('28 12:00'), timeZone: INDIA, firstDay: '2026-12-10', today: '2026-12-28' };
const DATES = Array.from({ length: 19 }, (_, n) => String(n + 10));
/** The days nobody asks about: an off day waits for nothing. */
const off = (date: string) => workDay(date, 'OFF');

type Given = Partial<Pick<AttendanceFacts, 'confirmed'>> & { corrections?: [string, ReturnType<typeof typed>][]; requests?: { date: Date; askedAt: Date }[]; clock?: Clock };
/** What waits, for somebody who has the 9 to 6 shift on the days named, and is off on the others. */
function waits(work: Record<string, WorkDay>, punches: PunchFacts[], { confirmed = new Map(), corrections = [], requests = [], clock = CLOCK }: Given = {}) {
  const days = DATES.map((date) => work[date] ?? off(date));
  const lines = new Map<string, Correction[]>();
  for (const [date, line] of corrections) lines.set(date, [...(lines.get(date) ?? []), { basis: basisOf(days.find((one) => one.date === date)!), ...line } as Correction]);
  const all = attendanceDays({ days, punches, confirmed, corrections: lines, kept: new Map() }, { from: clock.firstDay, to: clock.today, now: clock.now, timeZone: INDIA, forHr: true });
  const found = waitingDays(all, requests, clock);
  // Every day that HR's pages mark as waiting stands in the list, and no other.
  const asked = requests.map(({ date }) => date.toISOString().slice(0, 10));
  expect([...new Set(found.map(({ date }) => date))].sort()).toEqual([...new Set([...all.filter(isWaiting).map(({ date }) => date), ...asked])].sort());
  return found;
}
const works = (...dates: string[]) => Object.fromEntries(dates.map((date) => [date, workDay(date, GENERAL)]));
const short = (found: ReturnType<typeof waits>) => found.map(({ kind, date, since }) => [kind, date.slice(8), since]);
const request = (day: string, askedAt: string) => ({ date: new Date(`2026-12-${day}`), askedAt: at(askedAt) });
const OUTSIDE: Partial<PunchFacts> = { marks: ['OUTSIDE'], place: 'OUTSIDE', distance: 300 };

describe('what waits for HR about the days of a person', () => {
  it('nothing: a day that is done, off, or settled by HR', () => {
    expect(waits(works('24'), [checkIn('24 08:55'), checkOut('24 18:05')])).toEqual([]);
    expect(waits({}, [])).toEqual([]);
    expect(waits(works('24'), [], { corrections: [['2026-12-24', byHand('ABSENT')]] })).toEqual([]);
    expect(waits(works('24'), [checkIn('24 08:55')], { confirmed: new Map([['2026-12-24', confirmedAt('24 18:00', '25 10:00')]]) })).toEqual([]);
  });

  it('a day without a check-out that the company leaves open: not complete, since the last time for the check-out', () => {
    expect(short(waits({ 24: workDay('24', GENERAL, { forgotten: 'LEAVE_OPEN' }) }, [checkIn('24 08:55')]))).toEqual([['DAY', '24', at('24 22:00')]]);
    expect(short(waits(works('24'), [checkIn('24 08:55')]))).toEqual([['CHECK_OUT', '24', at('24 22:00')]]);
  });

  it.each<[string, string, Date]>([
    ['since the end of the shift', '24 13:40', at('24 18:00')],
    ['since the last check-out came, when that was later', '25 07:00', at('25 07:00')],
  ])('a day with one missed half, %s', (_, receivedAt, since) => {
    expect(short(waits(works('24'), [checkIn('24 08:55'), checkOut('24 13:30', { receivedAt: at(receivedAt) })]))).toEqual([['DAY', '24', since]]);
  });

  it('a day with work only outside the shift, or with a half missed by the times HR typed, not before the end of the shift', () => {
    expect(short(waits(works('24'), [checkIn('24 06:00'), checkOut('24 08:00')]))).toEqual([['DAY', '24', at('24 18:00')]]);
    const times = (when: string) => waits(works('24'), [], { corrections: [['2026-12-24', typed('24 09:00', '24 13:00', when)]] });
    expect(short(times('24 15:00'))).toEqual([['DAY', '24', at('24 18:00')]]);
    expect(short(times('25 10:00'))).toEqual([['DAY', '24', at('25 10:00')]]);
  });

  it('a missed half of a night shift, since the shift ended the next morning', () => {
    const night = { 24: workDay('24', NIGHT) };
    expect(short(waits(night, [checkIn('24 21:55'), checkOut('25 01:30')]))).toEqual([['DAY', '24', at('25 06:00')]]);
  });

  it('a shift on a holiday that HR marks, since the shift began', () => {
    expect(short(waits({ 24: workDay('24', GENERAL, { holiday: 'Pongal', way: 'NOT_NEEDED' }) }, []))).toEqual([['DAY', '24', at('24 09:00')]]);
    expect(waits({ 24: workDay('24', GENERAL, { holiday: 'Pongal' }) }, [])).toEqual([]);
  });

  it('a request, since it was asked, also about a day that waits for nothing else', () => {
    const found = waits(works('24'), [checkIn('24 08:55'), checkOut('24 18:05')], { requests: [request('24', '25 09:00')] });
    expect(short(found)).toEqual([['CORRECTION', '24', at('25 09:00')]]);
    expect(found[0]).toMatchObject({ alone: null, forgotten: 0, punchId: null, day: { date: '2026-12-24' }, request: { askedAt: at('25 09:00') } });
  });

  it('a request stands in the place of everything else that waits on its day', () => {
    const found = waits(works('23', '24'), [checkIn('23 08:55', OUTSIDE), checkIn('24 08:55', OUTSIDE)], { requests: [request('24', '25 09:00')] });
    expect(found.map(({ kind, date }) => [kind, date])).toEqual([['CORRECTION', '2026-12-24'], ['CHECK_IN', '2026-12-23']]);
  });

  it('a request about a day before those that can be changed can only be rejected', () => {
    expect(waits({}, [], { requests: [request('09', '10 09:00')] })).toEqual([{ kind: 'CORRECTION', date: '2026-12-09', since: at('10 09:00'), alone: 'TOO_OLD', forgotten: 0, day: null, punchId: null, request: request('09', '10 09:00') }]);
  });

  it('a line for each check-in to look at, since it arrived, before the automatic end of the same day', () => {
    const sentLater = checkOut('24 18:05', { ...OUTSIDE, receivedAt: at('25 07:00') });
    expect(waits(works('24'), [checkIn('24 08:55', OUTSIDE), sentLater]).map(({ kind, since, punchId }) => [kind, since, punchId])).toEqual([
      ['CHECK_IN', checkIn('24 08:55').receivedAt, checkIn('24 08:55').id], ['CHECK_IN', at('25 07:00'), sentLater.id],
    ]);
    // Decided about the check-in: what is left is the end.
    expect(waits(works('24'), [checkIn('24 08:55', { ...OUTSIDE, ...accepted('25 10:00') })]).map(({ kind }) => kind)).toEqual(['CHECK_OUT']);
  });

  it('a check-in after the shift stays to look at when HR typed only the one in the morning', () => {
    const back = checkIn('24 19:00', OUTSIDE);
    const punches = [checkIn('24 08:55', OUTSIDE), back, checkOut('24 20:00')];
    expect(waits(works('24'), punches, { corrections: [['2026-12-24', typed('24 09:00', null)]] }).map(({ punchId }) => punchId)).toEqual([back.id]);
    expect(waits(works('24'), punches, { corrections: [['2026-12-24', typed('24 09:00', '24 20:00')]] })).toEqual([]);
  });

  it('a check-in that was refused at the door, also when typed times have settled the day', () => {
    const refused = checkIn('24 08:55', { ...OUTSIDE, refused: true });
    expect(waits(works('24'), [refused]).map(({ kind, punchId }) => [kind, punchId])).toEqual([['CHECK_IN', refused.id]]);
    // One to look at is settled with the typed times.
    expect(waits(works('24'), [checkIn('24 08:55', OUTSIDE), checkOut('24 18:05', OUTSIDE)], { corrections: [['2026-12-24', typed('24 09:00', '24 18:00')]] })).toEqual([]);
    expect(waits(works('24'), [refused], { corrections: [['2026-12-24', typed('24 09:00', '24 18:00')]] }).map(({ kind }) => kind)).toEqual(['CHECK_IN']);
  });

  it('an automatic end, since the last time to check out; the fourth of a month stands alone', () => {
    const days = ['14', '15', '16', '17', '18'];
    const found = waits(works(...days), days.map((day) => checkIn(`${day} 08:55`)));
    expect(found.map(({ kind, forgotten, alone }) => [kind, forgotten, alone])).toEqual([1, 2, 3, 4, 5].map((n) => ['CHECK_OUT', n, n < 4 ? null : 'FORGOTTEN_OFTEN']));
    for (const { since, day } of found) {
      expect(since.toISOString()).toBe(day!.checkOutUntil);
      expect(since > at(`${day!.date.slice(8)} 18:00`)).toBe(true);
    }
  });

  it('an automatic end since the check-in arrived, when the phone had no internet until later', () => {
    const [line] = waits(works('24'), [checkIn('24 08:55', { receivedAt: at('26 07:00') })]);
    expect([line.kind, line.since]).toEqual(['CHECK_OUT', at('26 07:00')]);
  });

  it('two times to choose from stand alone, since the second one came', () => {
    const late = checkOut('24 20:30', { receivedAt: at('26 07:00') });
    const found = waits(works('24'), [checkIn('24 08:55'), late], { confirmed: new Map([['2026-12-24', confirmedAt('24 18:00', '25 10:00')]]) });
    expect(found.map(({ kind, alone, since }) => [kind, alone, since])).toEqual([['CHECK_OUT', 'TWO_TIMES', at('26 07:00')]]);
  });

  it('a day without a result: nobody came, since a late check-in can no longer arrive', () => {
    expect(short(waits(works('24'), []))).toEqual([['DAY', '24', at('26 00:00')]]);
    // After a rejected check-in, since that was said, and not before the same time.
    expect(short(waits(works('24'), [checkIn('24 08:55', rejected('27 10:00'))]))).toEqual([['DAY', '24', at('27 10:00')]]);
    expect(short(waits(works('24'), [checkIn('24 08:55', rejected('24 10:00'))]))).toEqual([['DAY', '24', at('26 00:00')]]);
  });

  it('a day that HR marks waits since its shift started, one without a shift since its first check-in', () => {
    expect(short(waits({ 24: workDay('24', GENERAL, { way: 'HR_MARKS' }) }, []))).toEqual([['DAY', '24', at('24 09:00')]]);
    const [line] = waits({ 24: workDay('24', 'NO_SHIFT') }, [checkIn('24 08:55'), checkOut('24 18:05')]);
    expect(line).toMatchObject({ kind: 'DAY', date: '2026-12-24' });
    expect(line.since.getTime()).toBeGreaterThanOrEqual(at('24 00:00').getTime());
  });

  it('a yes to a check-in does not make its day wait anew, a no does', () => {
    const marked = { 24: workDay('24', GENERAL, { way: 'HR_MARKS' as const }) };
    expect(short(waits(marked, [checkIn('24 08:55', { marks: ['NOT_BY_PHONE'], ...accepted('27 10:00') })]))).toEqual([['DAY', '24', at('24 09:00')]]);

    const free = { 24: workDay('24', 'NO_SHIFT') };
    const [came, left] = [checkIn('24 08:55', { ...OUTSIDE, ...accepted('27 10:00') }), checkOut('24 18:05', { ...OUTSIDE, ...accepted('27 10:01') })];
    expect(short(waits(free, [came, left]))).toEqual([['DAY', '24', left.receivedAt]]);
    const refused = [checkIn('24 08:55', { ...OUTSIDE, ...rejected('27 10:00') }), checkOut('24 18:05', { ...OUTSIDE, ...rejected('27 10:01') })];
    expect(short(waits(works('24'), refused))).toEqual([['DAY', '24', at('27 10:01')]]);
  });

  it('a corrected day that changed afterwards: since the check-in that came, and never before the correction', () => {
    const late = [checkIn('24 08:55', { receivedAt: at('26 07:00') }), checkOut('24 18:05', { receivedAt: at('26 07:01') })];
    const found = waits(works('24'), late, { corrections: [['2026-12-24', byHand('ABSENT', 'ABSENT', '25 10:00')]] });
    expect(short(found)).toEqual([['DAY', '24', at('26 07:01')]]);
    const moved = waits({ 24: workDay('24', NIGHT) }, [], { corrections: [['2026-12-24', { ...byHand('ABSENT', 'ABSENT', '25 10:00'), basis: basisOf(workDay('24', GENERAL)) }]] });
    expect(short(moved)).toEqual([['DAY', '24', at('25 10:00')]]);
  });
});
