import { accepted, byHand, checkIn, checkOut, leave } from './attendance.testing';
import type { Kept } from './corrections';
import { basisOn } from './day-changes';
import type { HalfResult } from './day-result';
import { viewOf, type ExtraFacts } from './extra-days';
import { daysOf, factsOf, full, LATER, on, usual, type Given } from './extra.testing';
import { asLocked, asLockedForExtra, COPY_KEPT, isAnotherDay, seenNow, type Copy } from './locked-days';
import type { PayDay } from './pay-day';

/** Monday 11 January 2027, closed on the 20th, and changed on the 21st after the month was paid. */
const LOCKED_AT = on('20 10:00');
const dayOf = (given: Given) => daysOf(given).find(({ date }) => date === full('11'))!;
function copyOf(given: Given, change?: [HalfResult, HalfResult]): Copy {
  const { punches: _, ...day } = dayOf(given);
  const pay = {} as PayDay;
  return {
    lockId: 'lock', month: '2027-01', lockedAt: LOCKED_AT, day: { ...day, extra: { day: null, week: null }, holidayWork: null, standsFor: null }, pay,
    change: change ? { first: change[0], second: change[1], pay, at: on('21 10:00') } : null,
  };
}
const between = (from: string, to: string, receivedAt?: Date) => [checkIn(on(`11 ${from}`), receivedAt && { receivedAt }), checkOut(on(`11 ${to}`), receivedAt && { receivedAt })];
const said = (...halves: [Parameters<typeof byHand>[0], Parameters<typeof byHand>[1]]): Given['corrections'] => ({ 11: [byHand(halves[0], halves[1], `${full('19')} 10:00`)] });
const FACTS: ExtraFacts = { confirmations: [], choices: [], jobLines: [], dateOfBirth: null, asked: new Set(), answered: new Map(), planned: () => ({ kind: 'SHIFT', holiday: null }) };
/** The minutes that the closed day has in its week. `now`: the day with what came since. */
const inWeek = (copy: Copy, now: Given) => viewOf([asLockedForExtra(dayOf(now), copy, { facts: factsOf(now) })], FACTS, LATER).days.get(full('11'))!.worked;

describe('a closed day in its week', () => {
  it('keeps what was worked in a half on leave, paid or not, when the other half was taken after the month was paid', () => {
    const until = (second: 'PAID' | 'UNPAID'): Given => ({ days: { 11: usual('11', { leave: leave(null, second) }) }, punches: between('09:00', '14:50') });
    expect(inWeek(copyOf(until('PAID'), ['ABSENT', 'LEAVE']), until('PAID'))).toBe(50);
    expect(inWeek(copyOf(until('UNPAID'), ['ABSENT', 'UNPAID_LEAVE']), until('UNPAID'))).toBe(50);
    // This half HR has changed too.
    expect(inWeek(copyOf(until('UNPAID'), ['PRESENT', 'ABSENT']), until('UNPAID'))).toBe(240);
  });

  it('holds no work in a half that HR made unpaid leave', () => {
    const given = { punches: between('09:00', '18:00') };
    expect(inWeek(copyOf(given, ['PRESENT', 'UNPAID_LEAVE']), given)).toBe(240);
  });

  it('gets no work from check-ins that came after it was closed, which it still shows', () => {
    const morning: Given = { days: { 11: usual('11', { leave: leave(null, 'PAID') }) }, punches: between('09:00', '13:00') };
    const later = { ...morning, punches: [...morning.punches!, ...between('14:00', '18:00', on('22 09:00'))] };
    const changed = copyOf(morning, ['ABSENT', 'LEAVE']);
    expect([inWeek(changed, morning), inWeek(changed, later)]).toEqual([0, 0]);
    // The same where HR had taken the half before the month was closed.
    const before = { corrections: said('ABSENT', null) };
    expect(inWeek(copyOf({ ...morning, ...before }), { ...later, ...before })).toBe(0);
    expect(asLockedForExtra(dayOf(later), changed, { facts: factsOf(later) }).punches).toHaveLength(4);
  });
});

describe('a closed day that is another one now', () => {
  // One check-in without a check-out: no minutes, and what HR set by hand stays.
  const absent: Given = { days: { 11: usual('11', { forgotten: 'LEAVE_OPEN' }) }, corrections: said('ABSENT', 'ABSENT') };
  const came = (receivedAt: string): Given => ({ ...absent, punches: [checkIn(on('11 09:00'), { receivedAt: on(receivedAt) })] });

  it('is one with a check-in that came after closing, also when it changes no half and no minutes', () => {
    const copy = copyOf(absent);
    const now = dayOf(came('22 09:00'));
    expect(now).toMatchObject({ first: 'ABSENT', second: 'ABSENT', workedMinutes: 0, lateMinutes: 0 });
    expect([isAnotherDay(dayOf(absent), copy), isAnotherDay(now, copy)]).toEqual([false, true]);
    expect(asLocked(now, copy, { facts: factsOf(came('22 09:00')) }).locked).toEqual({ month: '2027-01', changed: true });
  });

  it('has changed no more once HR has kept it, until something newer comes, for HR and for the person alike', () => {
    const copy = copyOf(absent);
    const lines: Kept[] = [];
    /** What HR and the person are told, with everything that HR kept so far. */
    const changed = (now: Given) => {
      const facts = { ...factsOf(now), kept: new Map([[full('11'), lines]]) };
      return [true, false].map((forHr) => asLocked(daysOf(now, facts, forHr).find(({ date }) => date === full('11'))!, copy, { facts }).locked!.changed);
    };
    const keep = (now: Given, at: string) => {
      const facts = factsOf(now);
      lines.push({ reason: 'A colleague sent it', by: 'HR person', at: on(at), basis: { ...basisOn(facts, full('11')), [COPY_KEPT]: seenNow({ facts }, dayOf(now)) } as Kept['basis'] });
    };
    // Only HR sees when one of them was accepted.
    const early = checkIn(on('11 08:30'), accepted('2027-01-18 10:00'));
    const tapped = (...more: NonNullable<Given['punches']>): Given => ({ ...absent, punches: [early, ...more] });
    const one = tapped(checkIn(on('11 09:00'), { receivedAt: on('22 09:00') }));
    const two = tapped(...one.punches!.slice(1), checkIn(on('11 09:30'), { receivedAt: on('23 09:00') }));
    expect([changed(tapped()), changed(one)]).toEqual([[false, false], [true, true]]);
    keep(one, '22 10:00');
    expect([changed(one), changed(two)]).toEqual([[false, false], [true, true]]);
    keep(two, '23 10:00');
    expect(changed(two)).toEqual([false, false]);
  });

  it('is none with a check-in that HR knew when they changed the paid day', () => {
    const copy = copyOf(absent, ['PRESENT', 'PRESENT']);
    expect([isAnotherDay(dayOf(came('20 12:00')), copy), isAnotherDay(dayOf(came('22 09:00')), copy)]).toEqual([false, true]);
  });
});
