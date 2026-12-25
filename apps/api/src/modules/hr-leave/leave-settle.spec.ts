import type { RosterDay } from '../hr-setup/roster-day';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { balanceOn, entriesOf } from './balance';
import type { LeavePerson } from './credits';
import { leaveCount } from './leave-count';
import { askedHalves, countHalves, halfKey, type LeaveAsk, type LeaveHalf } from './leave-halves';
import type { TypeFacts } from './leave-rules';
import { settle, type Settled, type StoredHalf } from './leave-settle';
import { leaveFrom, leaveType, line, opening, person, rules } from './leave.testing';

type Free = Record<string, 'OFF' | 'HOLIDAY'>;
const start = leaveFrom('2026-10-01');
const TODAY = parseDay('2026-12-23');
const CASUAL = leaveType();
/** 25 December is a holiday, and Sunday is off. */
const DECEMBER: Free = { '2026-12-25': 'HOLIDAY', '2026-12-27': 'OFF' };

const ask = (from: string, to = from, more: Partial<LeaveAsk> = {}): LeaveAsk => ({ from: parseDay(from), to: parseDay(to), part: 'WHOLE', takenOut: [], ...more });
const roster = ({ from, to }: LeaveAsk, free: Free): Pick<RosterDay, 'date' | 'kind' | 'holiday'>[] =>
  askedHalves({ from, to, part: 'FIRST', takenOut: [] }).map(({ date }) => ({ date, kind: free[date] ?? 'SHIFT', holiday: free[date] === 'HOLIDAY' ? 'Christmas' : null }));

type Asked = { ask: LeaveAsk; type?: TypeFacts };
/** What is there of a person, and what each change makes of it, as the server writes it down. */
function book(who: LeavePerson, types: TypeFacts[] = [CASUAL]) {
  let stored: StoredHalf[] = [];
  const same = (a: StoredHalf) => (b: StoredHalf) => a.requestId === b.requestId && halfKey(a) === halfKey(b);
  function count(requests: Record<string, Asked>, free: Free = DECEMBER, payFrom = '2026-11-01'): Settled {
    const counted = new Map(Object.entries(requests).map(([id, { ask: asked, type = CASUAL }]) => [id, { typeId: type.id, halves: countHalves(asked, roster(asked, free)).halves }]));
    return settle(who, new Map(types.map((type) => [type.id, type])), start, { stored: stored.filter(({ requestId, paid }) => counted.has(requestId) || !paid), counted, payFrom });
  }
  function save(...of: Parameters<typeof count>): Settled {
    const settled = count(...of);
    stored = [...stored.filter((half) => ![...settled.gone, ...settled.nowPaid].some(same(half))), ...settled.added, ...settled.nowPaid];
    who.lines.push(...settled.lines.map(({ requestId, typeId, date, kind, days }) => line(date, kind, days, { requestId, typeId })));
    return settled;
  }
  return { count, save, who, stored: () => stored };
}
const shown = (halves: readonly StoredHalf[]) => halves.map(({ date, half, paid }) => `${date.slice(8)} ${half}${paid ? '' : ' unpaid'}`);
const written = ({ lines }: Settled) => lines.map(({ date, kind, days }) => `${date.slice(8)} ${kind} ${days}`);
const NOTHING: Settled = { gone: [], added: [], nowPaid: [], lines: [] };
const withDays = (left: number) => person({ lines: [opening('2026-10-01', left)] });

describe('a leave that is settled', () => {
  const week = { a: { ask: ask('2026-12-24', '2026-12-31') } };

  it('takes its paid days from the balance, a line for each day', () => {
    const settled = book(withDays(4.5)).save(week);
    expect(shown(settled.added)).toEqual(['24 FIRST', '24 SECOND', '26 FIRST', '26 SECOND', '28 FIRST', '28 SECOND', '29 FIRST', '29 SECOND', '30 FIRST', '30 SECOND unpaid', '31 FIRST unpaid', '31 SECOND unpaid']);
    expect(written(settled)).toEqual(['24 TAKEN -1', '26 TAKEN -1', '28 TAKEN -1', '29 TAKEN -1', '30 TAKEN -0.5']);
    expect([settled.gone, settled.nowPaid]).toEqual([[], []]);
  });

  it('changes nothing when it is counted again and nothing is different', () => {
    const asha = book(withDays(4.5));
    asha.save(week);
    expect(asha.count(week)).toEqual(NOTHING);
  });

  it('gives a day back that becomes a day off, and pays the earliest unpaid halves with it', () => {
    const asha = book(withDays(4.5));
    asha.save(week);
    const settled = asha.save(week, { ...DECEMBER, '2026-12-26': 'OFF' });
    expect(shown(settled.gone)).toEqual(['26 FIRST', '26 SECOND']);
    expect(shown(settled.nowPaid)).toEqual(['30 SECOND', '31 FIRST']);
    expect(written(settled)).toEqual(['26 RETURNED 1', '30 TAKEN -0.5', '31 TAKEN -0.5']);
    // And back again: the day comes in unpaid, because the days are used.
    const back = asha.save(week);
    expect(shown(back.added)).toEqual(['26 FIRST unpaid', '26 SECOND unpaid']);
    expect(back.lines).toEqual([]);
  });

  it('pays unpaid halves once there are days for them, also of a leave that nobody changes', () => {
    const asha = book(withDays(4.5));
    asha.save(week);
    asha.who.lines.push(line('2026-12-23', 'ADJUSTED', 0.5));
    const settled = asha.save({});
    expect(shown(settled.nowPaid)).toEqual(['30 SECOND']);
    expect(written(settled)).toEqual(['30 TAKEN -0.5']);
    expect(asha.count({})).toEqual(NOTHING);
  });

  it('but not before the first day that can still change', () => {
    const asha = book(withDays(0));
    asha.save(week);
    asha.who.lines.push(line('2026-12-23', 'ADJUSTED', 5));
    expect(shown(asha.count({}, DECEMBER, '2026-12-30').nowPaid)).toEqual(['30 FIRST', '30 SECOND', '31 FIRST', '31 SECOND']);
  });

  it('gives everything back when it is cancelled, on the days it was taken from', () => {
    const asha = book(withDays(1.5));
    asha.save({ a: { ask: ask('2026-12-28', '2026-12-29') } });
    const cancelled = asha.save({ a: { ask: ask('2026-12-28', '2026-12-29', { takenOut: ['2026-12-28', '2026-12-29'] }) } });
    expect(written(cancelled)).toEqual(['28 RETURNED 1', '29 RETURNED 0.5']);
    expect(asha.stored()).toEqual([]);
  });

  it('that moves to the other half of a day gives one back and takes the other', () => {
    const asha = book(withDays(0.5));
    asha.save({ a: { ask: ask('2026-12-28', '2026-12-28', { part: 'FIRST' }) } });
    const moved = asha.save({ a: { ask: ask('2026-12-28', '2026-12-28', { part: 'SECOND' }) } });
    expect(written(moved)).toEqual(['28 RETURNED 0.5', '28 TAKEN -0.5']);
    expect(shown(asha.stored())).toEqual(['28 SECOND']);
  });

  it('has no line in the ledger when days of its kind are not counted', () => {
    const maternity = leaveType({ id: 'maternity', kind: 'MATERNITY' }, rules({ credit: 'NONE', days: 0 }));
    const unpaid = leaveType({ id: 'unpaid', kind: 'UNPAID' }, rules({ credit: 'NONE', days: 0 }));
    const asha = book(withDays(3), [maternity, unpaid]);
    const settled = asha.save({ a: { ask: ask('2026-12-28'), type: maternity }, b: { ask: ask('2026-12-29'), type: unpaid } });
    expect(shown(settled.added)).toEqual(['28 FIRST', '28 SECOND', '29 FIRST unpaid', '29 SECOND unpaid']);
    expect(settled.lines).toEqual([]);
    expect(asha.save({ a: { ask: ask('2026-12-28', '2026-12-28', { part: 'FIRST' }), type: maternity } }).lines).toEqual([]);
  });

  it('after any changes the lines are the paid halves, no day is there twice, and no balance is below zero', () => {
    let seed = 8;
    const random = (most: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % (most + 1);
    };
    const dayOf = (day: number) => formatDay(new Date(Date.UTC(2026, 11, 1 + day)));
    const types = [leaveType({}, rules({ credit: 'MONTHLY', carryOver: 2 }))];
    for (let turn = 0; turn < 12; turn += 1) {
      const asha = book(withDays(random(6)), types);
      const requests: Record<string, Asked> = {};
      const free: Free = {};
      for (let change = 0; change < 80; change += 1) {
        const what = random(4);
        const some = Object.keys(requests)[random(9)];
        const day = random(70);
        // Each leave has a week of its own, so that none asks for the days of another one.
        if (what === 0) requests[`r${day % 10}`] = { ask: ask(dayOf((day % 10) * 7), dayOf((day % 10) * 7 + random(6))) };
        if (what === 1 && some) requests[some].ask = { ...requests[some].ask, takenOut: [formatDay(requests[some].ask.from)] };
        if (what === 2) free[dayOf(day)] = 'OFF';
        if (what === 3) delete free[dayOf(day)];
        if (what === 4) asha.who.lines.push(line(dayOf(day), 'ADJUSTED', random(3) / 4 + 0.25));
        asha.save(requests, free, '2026-12-01');
        expect(asha.count(requests, free, '2026-12-01')).toEqual(NOTHING);

        const halves = asha.stored();
        expect(new Set(halves.map(halfKey)).size).toBe(halves.length);
        const taken = new Map<string, number>();
        for (const { kind, day: on, days } of asha.who.lines) if (kind === 'TAKEN' || kind === 'RETURNED') taken.set(formatDay(on), (taken.get(formatDay(on)) ?? 0) + days);
        for (const [date, days] of taken) expect(days).toBe(halves.filter((half) => half.date === date && half.paid).length * -0.5 + 0);
        const until = parseDay('2027-02-28');
        const entries = entriesOf(asha.who, types[0], start, until);
        for (let on = parseDay('2026-12-01'); on <= until; on = dayAfter(on)) expect(balanceOn(entries, types[0], start, on)).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('what a leave takes', () => {
  /** As a page asks before anything is saved. */
  function preview(who: LeavePerson, asked: LeaveAsk, { free = DECEMBER, type = CASUAL }: { free?: Free; type?: TypeFacts } = {}) {
    const { halves, notCounted } = countHalves(asked, roster(asked, free));
    const { added, lines } = settle(who, new Map([[type.id, type]]), start, { stored: [], counted: new Map([['new', { typeId: type.id, halves }]]), payFrom: '2026-11-01' });
    return leaveCount(who, type, start, { from: asked.from, halves: added, lines, notCounted }, TODAY);
  }

  it('says how many days, how many of them unpaid, what is left, and what costs nothing', () => {
    expect(preview(withDays(4.5), ask('2026-12-24', '2026-12-31'))).toEqual({
      days: 6, unpaidDays: 1.5, balance: { now: 4.5, after: 0 }, nextYear: null,
      notCounted: [{ date: '2026-12-25', why: 'HOLIDAY', name: 'Christmas' }, { date: '2026-12-27', why: 'OFF', name: null }],
    });
  });

  it('counts from the first day of the leave, with the days that are given until then', () => {
    expect(preview(person(), ask('2027-01-04', '2027-01-05'))).toMatchObject({ days: 2, unpaidDays: 0, balance: { now: 12, after: 10 }, nextYear: null });
  });

  it('says what is left of both leave years when it goes over', () => {
    const free: Free = { '2027-01-01': 'HOLIDAY', '2027-01-03': 'OFF' };
    expect(preview(withDays(2), ask('2026-12-28', '2027-01-05'), { free })).toMatchObject({ days: 7, unpaidDays: 2, balance: { now: 2, after: 0 }, nextYear: { now: 12, after: 9 } });
  });

  it('looks at the smallest balance, so days that are taken later are off already', () => {
    const who = person({ lines: [opening('2026-10-01', 5), line('2026-12-30', 'TAKEN', -2, { requestId: 'other' })] });
    expect(preview(who, ask('2026-12-24')).balance).toEqual({ now: 3, after: 2 });
  });

  it('has no balance where days are not counted', () => {
    const maternity = leaveType({ id: 'maternity', kind: 'MATERNITY' }, rules({ credit: 'NONE', days: 0 }));
    const weeks = ask('2027-01-04', '2027-07-04');
    const sundays: Free = Object.fromEntries(askedHalves(weeks).filter(({ date }) => parseDay(date).getUTCDay() === 0).map(({ date }: LeaveHalf) => [date, 'OFF' as const]));
    expect(preview(person(), weeks, { type: maternity, free: {} })).toEqual({ days: 182, unpaidDays: 0, balance: null, nextYear: null, notCounted: [] });
    expect(preview(person(), weeks, { type: maternity, free: sundays })).toMatchObject({ days: 156, unpaidDays: 0, balance: null });
  });
});
