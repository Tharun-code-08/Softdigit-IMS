import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { balanceOn, type Days } from './balance';
import type { LeavePerson, LineFacts } from './credits';
import { leaveCount } from './leave-count';
import { halfKey, type LeaveHalf } from './leave-halves';
import { payable } from './leave-paid';
import type { LeaveStart, TypeFacts } from './leave-rules';
import { entriesUntil, settle, type Changing, type Settled, type StoredHalf } from './leave-settle';
import { EARNED, earned, leaveFrom, leaveType, line, opening, person, rules } from './leave.testing';

const casual = leaveType();
const start = leaveFrom('2026-01-01');
const day = (date: string): LeaveHalf[] => [{ date, half: 'FIRST' }, { date, half: 'SECOND' }];
const days = (...dates: string[]) => dates.flatMap(day);
/** Casual leave with so many days left in 2026, and the 12 of 2027 to come. */
const left = (number: number, ...more: LineFacts[]) => person({ lines: [line('2026-01-01', 'CREDIT', 12, { key: 'YEAR:2026' }), line('2026-06-01', 'ADJUSTED', number - 12), ...more] });
const requested = (halves: LeaveHalf[], typeId = 'casual', id = 'a') => new Map([[id, { typeId, halves }]]);
const settled = (who: LeavePerson, more: Partial<Changing>, types: TypeFacts[] = [casual], from: LeaveStart = start) =>
  settle(who, new Map(types.map((type) => [type.id, type])), from, { stored: [], counted: new Map(), payFrom: '2026-11-01', ...more });
const said = (halves: StoredHalf[]) => halves.map(({ paid, ...half }) => `${halfKey(half).slice(5)}${paid ? '' : ' unpaid'}`);
const unpaidOf = (halves: readonly StoredHalf[]) => said(halves.filter(({ paid }) => !paid));

/** What is stored and written after a change. */
function after(who: LeavePerson, stored: readonly StoredHalf[], { gone, added, nowPaid, lines }: Settled): { who: LeavePerson; stored: StoredHalf[] } {
  const paidNow = new Set(nowPaid.map(halfKey));
  return {
    stored: [...stored.filter((half) => !gone.includes(half)).map((half) => (paidNow.has(halfKey(half)) ? { ...half, paid: true } : half)), ...added],
    who: { ...who, lines: [...who.lines, ...lines.map(({ date, kind, days: number, typeId }, index) => line(date, kind, number, { id: `${who.lines.length + index}`, typeId }))] },
  };
}

describe('which halves are paid', () => {
  const YEAR_END = days('2026-12-24', '2026-12-26', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31');

  it('until nothing is left: 4.5 days for 6', () => {
    const { added, lines } = settled(left(4.5), { counted: requested(YEAR_END) });
    expect(unpaidOf(added)).toEqual(['12-30 SECOND unpaid', '12-31 FIRST unpaid', '12-31 SECOND unpaid']);
    expect(lines.map(({ date, kind, days: number }) => [date.slice(5), kind, number])).toEqual([['12-24', 'TAKEN', -1], ['12-26', 'TAKEN', -1], ['12-28', 'TAKEN', -1], ['12-29', 'TAKEN', -1], ['12-30', 'TAKEN', -0.5]]);
  });

  it('a day that comes back pays for the earliest unpaid ones', () => {
    const first = settled(left(4.5), { counted: requested(YEAR_END) });
    const { who, stored } = after(left(4.5), [], first);
    const { gone, added, nowPaid, lines } = settled(who, { stored, counted: requested(YEAR_END.filter(({ date }) => date !== '2026-12-26')) });
    expect([said(gone), said(added), said(nowPaid)]).toEqual([['12-26 FIRST', '12-26 SECOND'], [], ['12-30 SECOND', '12-31 FIRST']]);
    expect(lines.map(({ date, kind, days: number }) => [date.slice(5), kind, number])).toEqual([['12-26', 'RETURNED', 1], ['12-30', 'TAKEN', -0.5], ['12-31', 'TAKEN', -0.5]]);
  });

  it('half a day given by hand pays for one half, and never for one before the first open day', () => {
    const { who, stored } = after(left(4.5), [], settled(left(4.5), { counted: requested(YEAR_END) }));
    const richer = { ...who, lines: [...who.lines, line('2026-12-20', 'ADJUSTED', 0.5)] };
    const unpaid = stored.filter(({ paid }) => !paid);
    expect(said(settled(richer, { stored: unpaid }).nowPaid)).toEqual(['12-30 SECOND']);
    expect(said(settled(richer, { stored: unpaid, payFrom: '2026-12-31' }).nowPaid)).toEqual(['12-31 FIRST']);
  });

  it('from the days of the next leave year, which are not written yet', () => {
    expect(said(settled(left(0), { counted: requested(days('2027-01-04', '2027-01-05')) }).added)).toEqual(['01-04 FIRST', '01-04 SECOND', '01-05 FIRST', '01-05 SECOND']);
  });

  it('never at the cost of leave that lies ahead', () => {
    const byMonth = leaveType({}, rules({ credit: 'MONTHLY' }));
    const from = leaveFrom('2027-01-01');
    const march = settled(person(), { counted: requested(days('2027-03-08', '2027-03-09', '2027-03-10')) }, [byMonth], from);
    const { who, stored } = after(person(), [], march);
    expect(unpaidOf(stored)).toEqual([]);
    const february = settled(who, { stored, counted: requested(day('2027-02-05'), 'casual', 'b') }, [byMonth], from);
    expect(unpaidOf(february.added)).toEqual(['02-05 FIRST unpaid', '02-05 SECOND unpaid']);
    const both = after(who, stored, february);
    const less = settled(both.who, { stored: both.stored, counted: requested(days('2027-03-08', '2027-03-09')) }, [byMonth], from);
    expect(said(less.nowPaid)).toEqual(['02-05 FIRST', '02-05 SECOND']);
  });

  it('from what comes over from the year before: 20 and 12', () => {
    const who = person({ lines: [opening('2026-01-01', 20, { typeId: 'earned' })] });
    const asked = Array.from({ length: 33 }, (_, n) => formatDay(new Date(Date.UTC(2027, 0, 1 + n))));
    const { added } = settled(who, { counted: requested(days(...asked), 'earned') }, [earned(rules({ ...EARNED, credit: 'YEARLY' }))], leaveFrom('2026-01-01'));
    // Nothing was given in 2026 but the opening balance, and the 12 of that year.
    expect(added.filter(({ paid }) => paid)).toHaveLength(66);
    const only20 = person({ lines: [line('2026-01-01', 'CREDIT', 12, { typeId: 'earned', key: 'YEAR:2026' }), line('2026-01-01', 'ADJUSTED', 8, { typeId: 'earned' })] });
    const again = settled(only20, { counted: requested(days(...asked), 'earned') }, [earned()], leaveFrom('2026-01-01'));
    expect(again.added.filter(({ paid }) => paid)).toHaveLength(64);
  });

  it('although the next year is below zero already, when it gets no lower by it', () => {
    const none = leaveType({}, rules({ credit: 'NONE', days: 0 }));
    const who = person({ lines: [line('2026-06-01', 'ADJUSTED', 3), line('2027-01-05', 'TAKEN', -1)] });
    expect(unpaidOf(settled(who, { counted: requested(day('2026-12-28')) }, [none]).added)).toEqual([]);
  });

  it('all of maternity leave and nothing of leave without pay, and no line for either', () => {
    const maternity = leaveType({ id: 'maternity', kind: 'MATERNITY' }, rules({ credit: 'NONE', days: 0, onlyHr: true }));
    const unpaid = leaveType({ id: 'unpaid', kind: 'UNPAID' }, rules({ credit: 'NONE', days: 0 }));
    const dates = Array.from({ length: 182 }, (_, n) => formatDay(new Date(Date.UTC(2027, 0, 4 + n))));
    const long = settled(person(), { counted: requested(days(...dates), 'maternity') }, [maternity]);
    expect([long.added.length, unpaidOf(long.added), long.lines]).toEqual([364, [], []]);
    const without = settled(person(), { counted: requested(day('2026-12-28'), 'unpaid') }, [unpaid]);
    expect([unpaidOf(without.added).length, without.lines]).toEqual([2, []]);
    expect(settled(person(), { stored: without.added }, [unpaid]).nowPaid).toEqual([]);
  });

  it('is the same as looking at every balance after every half', () => {
    const random = seeded(7);
    for (let round = 0; round < 300; round += 1) {
      const carryOver = [0, 5, 45, null][random(4)];
      const type = leaveType({}, rules({ credit: random(2) ? 'MONTHLY' : 'YEARLY', days: 6 + random(12), carryOver }));
      const from = leaveFrom('2026-01-01', 1 + random(2) * 3);
      const lines = Array.from({ length: random(6) }, () => line(anyDay(random), random(2) ? 'ADJUSTED' : 'TAKEN', (random(9) - 5) / 2));
      const halves = days(...new Set(Array.from({ length: 1 + random(12) }, () => anyDay(random)))).sort((a, b) => halfKey(a).localeCompare(halfKey(b)));
      const entries = entriesUntil(person({ lines }), type, from, halves);
      expect(payable(entries, type, from, halves)).toEqual(slowly(entries, type, from, halves));
    }
  });
});

describe('any number of changes', () => {
  it('leaves lines that fit the paid halves, no balance below zero, and nothing to do', () => {
    const random = seeded(11);
    let state = { who: left(5), stored: [] as StoredHalf[] };
    const requests = new Map<string, LeaveHalf[]>();
    for (let round = 0; round < 400; round += 1) {
      const id = String(random(8));
      if (random(5) === 0) state.who.lines.push(line(anyDay(random), 'ADJUSTED', 0.5, { id: `hand ${round}` }));
      const free = (half: LeaveHalf) => ![...requests].some(([other, halves]) => other !== id && halves.some((one) => halfKey(one) === halfKey(half)));
      const first = parseDay(anyDay(random));
      const asked = random(4) === 0 ? [] : days(...Array.from({ length: 1 + random(6) }, (_, n) => formatDay(new Date(first.getTime() + n * 86_400_000))));
      requests.set(id, asked.filter(() => random(6) > 0).filter(free));
      const change = { stored: state.stored, counted: requested(requests.get(id)!, 'casual', id), payFrom: '2026-01-01' };
      state = after(state.who, state.stored, settled(state.who, change));

      expect(new Set(state.stored.map(halfKey)).size).toBe(state.stored.length);
      expect(state.stored.map(halfKey).sort()).toEqual([...requests.values()].flat().map(halfKey).sort());
      const ledger = new Map<string, number>();
      for (const { kind, day: on, days: number } of state.who.lines) if (kind === 'TAKEN' || kind === 'RETURNED') ledger.set(formatDay(on), (ledger.get(formatDay(on)) ?? 0) + number);
      for (const { date, paid } of state.stored) if (paid) ledger.set(date, (ledger.get(date) ?? 0) + 0.5);
      expect([...ledger.values()].every((number) => number === 0)).toBe(true);
      const again = settled(state.who, { stored: state.stored, counted: requested(requests.get(id)!, 'casual', id), payFrom: '2026-01-01' });
      expect(again).toEqual({ gone: [], added: [], nowPaid: [], lines: [] });
    }
    const entries = entriesUntil(state.who, casual, start, []);
    for (let on = parseDay('2026-01-01'); on <= parseDay('2027-12-31'); on = dayAfter(on)) expect(balanceOn(entries, casual, start, on)).toBeGreaterThanOrEqual(0);
  });
});

describe('what a request takes', () => {
  const today = parseDay('2026-12-24');
  const count = (who: LeavePerson, asked: LeaveHalf[], type = casual) => leaveCount(who, type, start, { from: parseDay(asked[0].date), added: settled(who, { counted: requested(asked, type.id) }, [type]).added, notCounted: [] }, today);

  it('in one leave year', () => {
    expect(count(left(4.5), days('2026-12-24', '2026-12-26', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'))).toEqual({ days: 6, unpaidDays: 1.5, balance: { now: 4.5, after: 0 }, nextYear: null, notCounted: [] });
    expect(count(left(0), days('2027-01-04', '2027-01-05'))).toEqual({ days: 2, unpaidDays: 0, balance: { now: 12, after: 10 }, nextYear: null, notCounted: [] });
  });

  it('in two leave years', () => {
    expect(count(left(2), days('2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-02', '2027-01-04', '2027-01-05'))).toEqual({ days: 7, unpaidDays: 2, balance: { now: 2, after: 0 }, nextYear: { now: 12, after: 9 }, notCounted: [] });
  });

  it('nothing of a balance for leave without pay', () => {
    expect(count(left(2), day('2026-12-28'), leaveType({ id: 'unpaid', kind: 'UNPAID' }, rules({ credit: 'NONE', days: 0 })))).toEqual({ days: 1, unpaidDays: 1, balance: null, nextYear: null, notCounted: [] });
  });

  it('in the past: what was left on the first day of it', () => {
    expect(count(left(2), day('2026-12-01'))).toMatchObject({ balance: { now: 2, after: 1 } });
  });
});

function seeded(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}
const anyDay = (random: ReturnType<typeof seeded>) => formatDay(new Date(Date.UTC(2026, random(24), 1 + random(28))));

/** Tries each half, and looks at every balance until the end. */
function slowly(entries: readonly Days[], type: TypeFacts, from: LeaveStart, halves: readonly LeaveHalf[]): boolean[] {
  const all = [...entries];
  const last = [...all.map(({ day: on }) => on), ...halves.map(({ date }) => parseDay(date))].sort((a, b) => a.getTime() - b.getTime()).at(-1)!;
  return halves.map(({ date }) => {
    const tried = [...all, { day: parseDay(date), days: -0.5 }];
    const looked = [date, ...all.map(({ day: on }) => formatDay(on)), '2026-04-01', '2027-01-01', '2027-04-01', '2028-01-01', '2028-04-01'].filter((one) => one >= date && parseDay(one) <= last).map(parseDay);
    const isPaid = looked.every((on) => balanceOn(tried, type, from, on) >= 0 || balanceOn(tried, type, from, on) >= balanceOn(all, type, from, on));
    if (isPaid) all.push({ day: parseDay(date), days: -0.5 });
    return isPaid;
  });
}
