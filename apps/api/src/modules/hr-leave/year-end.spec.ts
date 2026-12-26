import { formatDay, parseDay } from '../payroll/pay-lines';
import { balanceOf, balanceOn, entriesOf, yearLines } from './balance';
import type { LeavePerson, LineFacts } from './credits';
import { payable } from './leave-paid';
import { whyNotConfirmText } from './leave-refusals';
import type { TypeFacts } from './leave-rules';
import { leaveYearOf } from './leave-year';
import { by, EARNED, earned, leaveFrom, leaveType, line, opening, person, rules } from './leave.testing';
import { endingLines, endingOf, endingsOf, isOpen, leastCarried } from './year-end';

const START = leaveFrom('2026-12-01');
const OLD = leaveYearOf(parseDay('2026-12-31'), 1);
const NEW = leaveYearOf(parseDay('2027-01-01'), 1);
const casual = leaveType();
/** So many days are left at the end of 2026. */
const has = (days: number, type: TypeFacts, ...more: LineFacts[]) => person({ lines: [opening('2026-12-01', days, by(type)), ...more] });
const ending = (who: LeavePerson, type: TypeFacts) => endingOf(who, type, START, OLD)!;
let nr = 0;
/** After HR said yes, with this number instead of the one that is proposed. */
function confirm(who: LeavePerson, type: TypeFacts, days = ending(who, type).carriedOver): LeavePerson {
  const lines = endingLines(ending(who, type), days, OLD).map(({ kind, day, days: number, part }) => line(formatDay(day), kind, number, { ...by(type), id: `${part} ${(nr += 1)}` }));
  return { ...who, lines: [...who.lines, ...lines] };
}
const on = (who: LeavePerson, type: TypeFacts, day: string) => balanceOn(entriesOf(who, type, START, parseDay('2027-12-31')), type, START, parseDay(day));

describe('what becomes of the days that are left', () => {
  it.each<[string, TypeFacts, number, number, number, number]>([
    ['earned leave above the limit', earned(), 50, 45, 5, 57], ['earned leave', earned(), 20, 20, 0, 32], ['casual leave', casual, 3, 0, 3, 12],
    ['no limit', earned(rules({ ...EARNED, carryOver: null })), 50, 50, 0, 62],
  ])('%s', (_what, type, days, carriedOver, lapses, january) => {
    const who = has(days, type);
    expect(ending(who, type)).toMatchObject({ left: days, carriedOver, lapses, before: { carriedOver: 0, lapses: 0 } });
    // The yes changes no balance: what comes over could be used before.
    for (const one of [who, confirm(who, type)]) expect(on(one, type, '2027-01-01')).toBe(january);
    expect(isOpen(ending(who, type))).toBe(true);
    expect(isOpen(ending(confirm(who, type), type))).toBe(false);
  });

  it('all of what is below zero comes over', () => {
    const who = person({ lines: [line('2026-12-10', 'TAKEN', -2)] });
    expect(ending(who, casual)).toMatchObject({ left: -2, carriedOver: -2, lapses: 0 });
    expect(on(confirm(who, casual), casual, '2027-01-01')).toBe(10);
  });

  it('says nothing about a type without days, and about somebody who has left', () => {
    expect(endingsOf(has(0, casual), [casual, earned(), leaveType({ id: 'unpaid', kind: 'UNPAID' })], START, OLD)).toEqual([]);
    expect(endingsOf({ ...has(5, casual), exitDate: parseDay('2026-12-31') }, [casual], START, OLD)).toEqual([]);
    expect(endingsOf({ ...has(5, casual), exitDate: parseDay('2027-01-01') }, [casual], START, OLD)).toHaveLength(1);
  });
});

describe('after the yes', () => {
  it('the lines end the old year at zero, and the new one begins with what came over', () => {
    const who = confirm(has(50, earned()), earned());
    const shown = (year: typeof OLD) => yearLines(who, [earned()], START, year, parseDay('2027-01-01')).map(({ id, day, kind, days, after }) => `${formatDay(day)} ${kind} ${days} = ${after}${id ? '' : ' (not written)'}`);
    expect(shown(OLD)).toEqual(['2026-12-01 OPENING 50 = 50', '2026-12-31 CARRIED_OVER -45 = 5', '2026-12-31 LAPSED -5 = 0']);
    expect(shown(NEW)).toEqual(['2027-01-01 CARRIED_OVER 45 = 45', '2027-01-01 CREDIT 12 = 57 (not written)']);
    expect(balanceOf(who, earned(), START, parseDay('2027-01-05'))).toMatchObject({ left: 57, fromLastYear: 45, creditedThisYear: 12 });
  });

  it('a day of the old year that comes back is open again, and lapses above the limit', () => {
    const back = line('2026-12-16', 'RETURNED', 1);
    const more = confirm(has(20, earned()), earned());
    const again = { ...more, lines: [...more.lines, { ...back, ...by(earned()) }] };
    expect(ending(again, earned())).toEqual({ typeId: 'earned', left: 21, carriedOver: 21, lapses: 0, before: { carriedOver: 20, lapses: 0 } });
    // It counts before the second yes, and that writes only the difference.
    expect(on(again, earned(), '2027-01-01')).toBe(33);
    expect(endingLines(ending(again, earned()), 21, OLD).map(({ kind, days }) => [kind, days])).toEqual([['CARRIED_OVER', -1], ['CARRIED_OVER', 1]]);
    expect(on(confirm(again, earned()), earned(), '2027-01-01')).toBe(33);

    const full = confirm(has(3, casual), casual);
    expect(ending({ ...full, lines: [...full.lines, back] }, casual)).toMatchObject({ left: 4, carriedOver: 0, lapses: 4, before: { carriedOver: 0, lapses: 3 } });
  });

  it('days that lapsed still pay for leave of the old year, as long as it can change', () => {
    const who = confirm(has(3, casual), casual);
    const halves = [{ date: '2026-12-30', half: 'FIRST' as const }, { date: '2027-01-04', half: 'FIRST' as const }];
    expect(payable(entriesOf(who, casual, START, parseDay('2027-12-31')), casual, START, halves)).toEqual([true, true]);
  });
});

describe('another number than the proposed one', () => {
  const took = (days: number, type: TypeFacts) => line('2027-01-04', 'TAKEN', -days, by(type));
  const owed = leaveType({ id: 'owed', kind: 'DAY_OFF_OWED' }, rules({ credit: 'NONE', days: 0, carryOver: null }));
  const saves = leaveType({ kind: 'OTHER' }, rules({ carryOver: 10 }));
  const least = (who: LeavePerson, type: TypeFacts, byLaw = 0) => leastCarried(who, type, START, OLD, ending(who, type), byLaw);

  it('leaves every day of the new year at zero or more', () => {
    // 12 new days on 1 January, and 15 are taken.
    expect(least(has(8, saves, took(15, saves)), saves)).toBe(3);
    expect(least(has(8, saves), saves)).toBe(0);
  });

  it('never takes what the law lets people save up, or a day off that is owed', () => {
    expect(least(has(50, earned()), earned(), 45)).toBe(45);
    expect(least(has(20, earned()), earned(), 45)).toBe(20);
    expect(least(has(2, owed), owed)).toBe(2);
  });

  it('counts from then on, also above the limit', () => {
    const more = confirm(has(50, earned()), earned(), 47);
    expect([on(more, earned(), '2027-01-01'), isOpen(ending(more, earned()))]).toEqual([59, false]);
    const fewer = confirm(has(8, saves), saves, 1);
    expect([on(fewer, saves, '2027-01-01'), isOpen(ending(fewer, saves))]).toEqual([13, false]);
  });
});

describe('a number that HR typed, after a later yes', () => {
  const saves = leaveType({ kind: 'OTHER' }, rules({ carryOver: 10 }));
  /** Said yes on a day, with a number of their own or with the one that is proposed. */
  function yes(who: LeavePerson, type: TypeFacts, when: string, own?: number): LeavePerson {
    const now = ending(who, type);
    const lines = endingLines(now, own ?? now.carriedOver, OLD).map(({ kind, day, days, part }) =>
      line(formatDay(day), kind, days, { ...by(type), id: `${part} ${(nr += 1)}`, enteredAt: parseDay(when), reason: own === undefined ? null : 'Agreed so' }));
    return { ...who, lines: [...who.lines, ...lines] };
  }
  const more = (who: LeavePerson, ...lines: LineFacts[]) => ({ ...who, lines: [...who.lines, ...lines] });
  /** So many days are taken late, the year is confirmed once more, and then they come back. */
  const thereAndBack = (who: LeavePerson, type: TypeFacts, days: number) =>
    more(yes(more(who, line('2026-12-20', 'TAKEN', -days, by(type))), type, '2027-01-20'), line('2026-12-20', 'RETURNED', days, by(type)));

  it('still holds when the days come back, below the limit and above it', () => {
    expect(ending(thereAndBack(yes(has(8, saves), saves, '2027-01-05', 1), saves, 7), saves)).toMatchObject({ left: 8, carriedOver: 1, lapses: 7 });
    expect(ending(thereAndBack(yes(has(50, earned()), earned(), '2027-01-05', 47), earned(), 5), earned())).toMatchObject({ left: 50, carriedOver: 47, lapses: 3 });
    // Where nobody typed one, the limit of the type does.
    expect(ending(thereAndBack(yes(has(50, earned()), earned(), '2027-01-05'), earned(), 5), earned())).toMatchObject({ left: 50, carriedOver: 45, lapses: 5 });
  });

  it('gives way to another one, up to all of the days', () => {
    const one = thereAndBack(yes(has(8, saves), saves, '2027-01-05', 1), saves, 7);
    expect(leastCarried(one, saves, START, OLD, ending(one, saves), 0)).toBe(0);
    const all = yes(one, saves, '2027-02-01', 8);
    expect([ending(all, saves), isOpen(ending(all, saves))]).toMatchObject([{ left: 8, carriedOver: 8, lapses: 0 }, false]);
  });
});

it('says how the days of the last month get settled: by closing it, or by themselves where nobody closes months', () => {
  const [closes, not] = [true, false].map((one) => whyNotConfirmText('MONTH_OPEN', parseDay('2026-12-31'), one));
  expect(closes).toBe('The days until 31 December 2026 can still change. Close that month first, under Month close.');
  expect(not).toBe('The days until 31 December 2026 can still change. Wait until they can no longer change.');
});

it('the yes to a year never changes a balance, whatever is left and taken', () => {
  let seed = 7;
  const random = (most: number) => (seed = (seed * 48271) % 2147483647) % most;
  for (let round = 0; round < 1000; round += 1) {
    const type = leaveType({}, rules({ credit: random(2) ? 'MONTHLY' : 'YEARLY', days: random(20), carryOver: [null, 0, 5, 45][random(4)] }));
    const taken = Array.from({ length: random(6) }, () => line(`2026-12-${10 + random(20)}`, 'TAKEN', -0.5));
    const who = has(random(60), type, ...taken, ...Array.from({ length: random(4) }, () => line(`2027-0${1 + random(9)}-10`, 'TAKEN', -1)));
    if (!endingOf(who, type, START, OLD)) continue;
    const done = confirm(who, type);
    for (const day of ['2026-12-31', '2027-01-01', '2027-06-30', '2027-12-31']) expect(on(done, type, day)).toBe(on(who, type, day));
    expect(isOpen(ending(done, type))).toBe(false);
  }
});
