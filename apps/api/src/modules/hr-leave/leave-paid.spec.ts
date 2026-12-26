import { formatDay, parseDay } from '../payroll/pay-lines';
import { balanceOn, entriesOf, type Days } from './balance';
import { askedHalves, type LeaveHalf } from './leave-halves';
import { payable } from './leave-paid';
import type { LeaveStart, TypeFacts } from './leave-rules';
import { EARNED, earned, leaveFrom, leaveType, line, opening, person, rules } from './leave.testing';

const start = leaveFrom('2026-10-01');
const days = (from: string, to = from): LeaveHalf[] => askedHalves({ from: parseDay(from), to: parseDay(to), part: 'WHOLE', takenOut: [] });
const entry = (day: string, of: number): Days => ({ day: parseDay(day), days: of });
const paid = (halves: LeaveHalf[], type: TypeFacts, entries: Days[], from: LeaveStart = start) => payable(entries, type, from, halves);
const howMany = (...of: Parameters<typeof paid>) => paid(...of).filter(Boolean).length / 2;

describe('which halves of a leave are paid', () => {
  const byHand = leaveType({}, rules({ credit: 'NONE', days: 0, carryOver: null }));

  it('the first ones, as long as there is something left', () => {
    expect(paid(days('2026-12-28', '2026-12-29'), byHand, [entry('2026-10-01', 1.5)])).toEqual([true, true, true, false]);
    expect(paid(days('2026-12-28'), byHand, [entry('2026-10-01', 0.4)])).toEqual([false, false]);
    expect(paid(days('2026-12-28'), byHand, [])).toEqual([false, false]);
  });

  it('by days that are given until then, not by those of today', () => {
    const who = person();
    expect(howMany(days('2027-01-04', '2027-01-05'), leaveType(), entriesOf(who, leaveType(), leaveFrom('2027-01-01'), parseDay('2027-01-05')), leaveFrom('2027-01-01'))).toBe(2);
  });

  it('not when a later day that is approved already would lose its pay', () => {
    const byMonth = leaveType({}, rules({ credit: 'MONTHLY' }));
    const from = leaveFrom('2027-01-01');
    const february = (...march: string[]) => {
      const who = person({ lines: march.map((day) => line(day, 'TAKEN', -1)) });
      return howMany(days('2027-02-05'), byMonth, entriesOf(who, byMonth, from, parseDay('2027-03-31')), from);
    };
    expect(february('2027-03-08', '2027-03-09', '2027-03-10')).toBe(0);
    expect(february('2027-03-08', '2027-03-09')).toBe(1);
  });

  it('with what goes over into the next leave year, up to its limit', () => {
    const who = person({ lines: [opening('2026-10-01', 20, { typeId: 'earned' })] });
    const type = earned(rules(EARNED));
    expect(howMany(days('2027-01-01', '2027-03-31'), type, entriesOf(who, type, start, parseDay('2027-03-31')))).toBe(32);
    // Nothing goes over: the two days of the old year are used first, and the new year has its own.
    const casual = person({ lines: [opening('2026-10-01', 2)] });
    const halves = [...days('2026-12-28', '2026-12-31'), ...days('2027-01-02'), ...days('2027-01-04', '2027-01-05')];
    expect(paid(halves, leaveType(), entriesOf(casual, leaveType(), start, parseDay('2027-01-05'))).map((is, place) => `${halves[place].date.slice(8)} ${is ? 'paid' : 'unpaid'}`)).toEqual([
      '28 paid', '28 paid', '29 paid', '29 paid', '30 unpaid', '30 unpaid', '31 unpaid', '31 unpaid', '02 paid', '02 paid', '04 paid', '04 paid', '05 paid', '05 paid',
    ]);
  });

  it('also when the next leave year is below zero already, as long as it does not get lower', () => {
    const none = leaveType({}, rules({ credit: 'NONE', days: 0, carryOver: 0 }));
    const entries = [entry('2026-10-01', 3), entry('2027-01-05', -1)];
    expect(howMany(days('2026-12-28'), none, entries)).toBe(1);
    // Here the day would come out of the next year.
    expect(howMany(days('2026-12-28'), byHand, [entry('2026-10-01', 3), entry('2027-01-05', -4)])).toBe(0);
  });

  it('all of maternity leave and nothing of leave without pay, whatever is left', () => {
    const maternity = leaveType({ kind: 'MATERNITY' }, rules({ credit: 'NONE', days: 0 }));
    expect(howMany(days('2027-01-04', '2027-07-04'), maternity, [])).toBe(182);
    expect(howMany(days('2027-01-04'), leaveType({ kind: 'UNPAID' }), [entry('2026-10-01', 9)])).toBe(0);
  });

  it('none, when none are asked for', () => {
    expect(paid([], leaveType(), [])).toEqual([]);
  });

  /** The rule word by word: one half after the other, with every balance of every day before and after it. */
  function slowly(entries: Days[], type: TypeFacts, from: LeaveStart, halves: LeaveHalf[], last: Date): boolean[] {
    const now = [...entries];
    return halves.map(({ date }) => {
      const less = [...now, entry(date, -0.5)];
      for (let day = parseDay(date); day <= last; day = new Date(day.getTime() + 86_400_000)) {
        const [was, is] = [balanceOn(now, type, from, day), balanceOn(less, type, from, day)];
        if (is < 0 && is < was) return false;
      }
      now.push(entry(date, -0.5));
      return true;
    });
  }

  it('gives the same as looking at every balance of every day', () => {
    let seed = 961;
    const random = (most: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % (most + 1);
    };
    const dayOf = (day: number) => formatDay(new Date(Date.UTC(2026, 9, 1 + day)));
    for (let turn = 0; turn < 250; turn += 1) {
      const type = leaveType({}, rules({ credit: 'NONE', days: 0, carryOver: [null, 0, 1, 3][random(3)] }));
      const from = leaveFrom('2026-10-01', [1, 4, 11][random(2)]);
      const entries = Array.from({ length: random(7) }, () => entry(dayOf(random(230)), (random(20) - 8) / 4));
      const first = random(200);
      const halves = days(dayOf(first), dayOf(first + random(9)));
      const last = [...entries.map(({ day }) => day), parseDay(halves.at(-1)!.date)].reduce((a, b) => (a > b ? a : b));
      expect({ turn, paid: payable(entries, type, from, halves) }).toEqual({ turn, paid: slowly(entries, type, from, halves, last) });
    }
  });
});
