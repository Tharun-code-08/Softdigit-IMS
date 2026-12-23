import type { PayLineEndReason } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import { dayBefore, formatDay, paidDays, parseDay, payLineState, replayPayLines, type PayLineEntry } from './pay-lines';

const line = (id: string, from: string, to: string | null = null, endReason: PayLineEndReason | null = to ? 'REPLACED' : null) => ({
  id,
  effectiveFrom: parseDay(from),
  effectiveTo: to ? parseDay(to) : null,
  endReason,
});

describe('the state of a pay line', () => {
  const today = parseDay('2027-05-10');
  it.each([
    ['open since January', line('a', '2027-01-01'), 'CURRENT'],
    ['starts today', line('a', '2027-05-10'), 'CURRENT'],
    ['last day is today', line('a', '2027-01-01', '2027-05-10'), 'CURRENT'],
    ['ended yesterday', line('a', '2027-01-01', '2027-05-09'), null],
    ['starts tomorrow', line('a', '2027-05-11'), 'UPCOMING'],
    ['a correction never counts', line('a', '2027-01-01', null, 'CORRECTED'), null],
  ])('%s', (_name, row, state) => expect(payLineState(row, today)).toBe(state));
});

const HOUR_MS = 60 * 60 * 1000;
const dayOf = (instant: Date) => businessDate(instant, 'Asia/Kolkata');

/** The pay of one component as somebody types it, step by step: each step is an hour after the one before. */
class Typed {
  private rows: PayLineEntry[] = [];
  private clock = parseDay('2027-01-01').getTime();

  /** Moves on to this day, or by a number of days. */
  on(day: string | number) {
    this.clock = typeof day === 'number' ? this.clock + day * 24 * HOUR_MS : parseDay(day).getTime();
    return this;
  }
  get today() {
    return dayOf(new Date(this.clock));
  }
  private now() {
    return new Date((this.clock += HOUR_MS / 60));
  }
  set(id: string, from: string) {
    const createdAt = this.now();
    this.rows.push({ id, effectiveFrom: parseDay(from), createdAt, typedOn: dayOf(createdAt), endedOn: null, endedAt: null, voidedAt: null });
    return this;
  }
  end(id: string, lastDay: string) {
    Object.assign(this.row(id), { endedOn: parseDay(lastDay), endedAt: this.now() });
    return this;
  }
  mistake(id: string) {
    this.row(id).voidedAt = this.now();
    return this;
  }
  /** What switching the component off stores: also on lines that do not count now, or a later mistake could revive them. */
  switchOff(lastDay: Date) {
    for (const row of this.rows.filter((entry) => !entry.voidedAt)) {
      if (row.effectiveFrom > lastDay) this.mistake(row.id);
      else if (!row.endedOn || row.endedOn > lastDay) this.end(row.id, formatDay(lastDay));
    }
    return this;
  }
  row(id: string) {
    return this.rows.find((row) => row.id === id)!;
  }
  get entries() {
    return this.rows;
  }
  lines() {
    const ends = replayPayLines(this.rows);
    return this.rows.map((row) => ({ ...row, ...ends.get(row.id)! }));
  }
  /** id -> 'last day reason', 'open' or 'CORRECTED'. */
  result() {
    return Object.fromEntries(
      this.lines().map(({ id, effectiveTo, endReason }) => [id, effectiveTo ? `${formatDay(effectiveTo)} ${endReason}` : (endReason ?? 'open')]),
    );
  }
  /** Which lines are paid on each day of the years the tests use. */
  daily(days: Date[]) {
    const lines = this.lines();
    return days.map((day) => lines.filter((row) => paidDays(row, { from: day, to: day })).map((row) => row.id).join('+'));
  }
}
const typed = () => new Typed();

describe('a new amount', () => {
  it('a raise ends the old line the day before', () => {
    expect(typed().set('old', '2027-01-01').on('2027-05-10').set('new', '2027-06-01').result()).toEqual({ old: '2027-05-31 REPLACED', new: 'open' });
  });

  it('the same start date corrects the old line, planned or not', () => {
    expect(typed().on('2027-05-10').set('typo', '2027-05-01').set('new', '2027-05-01').result()).toEqual({ typo: 'CORRECTED', new: 'open' });
    expect(typed().on('2027-05-10').set('typo', '2027-07-01').set('new', '2027-07-01').result()).toEqual({ typo: 'CORRECTED', new: 'open' });
  });

  it('a back-dated change replaces what it now covers and cuts the line before it', () => {
    const pay = typed().set('jan', '2027-01-01').on('2027-05-10').set('may10', '2027-05-10').on('2027-05-12').set('may1', '2027-05-01');
    expect(pay.result()).toEqual({ jan: '2027-04-30 REPLACED', may10: 'CORRECTED', may1: 'open' });
  });

  it('keeps every planned change and stops before the first', () => {
    const pay = typed().set('now', '2027-01-01').on('2027-05-10').set('jul', '2027-07-01').set('sep', '2027-09-01').set('may', '2027-05-01');
    expect(pay.result()).toEqual({ now: '2027-04-30 REPLACED', jul: '2027-08-31 REPLACED', sep: 'open', may: '2027-06-30 REPLACED' });
  });

  it('a line that starts on the day the amount is typed is not planned any more', () => {
    // 20:00 UTC on 30 June is already 1 July in India.
    const pay = typed().on('2027-06-01').set('jul', '2027-07-01');
    const createdAt = new Date('2027-06-30T20:00:00Z');
    pay.entries.push({ ...pay.row('jul'), id: 'jun', effectiveFrom: parseDay('2027-06-10'), createdAt, typedOn: dayOf(createdAt) });
    expect(pay.result()).toEqual({ jul: 'CORRECTED', jun: 'open' });
  });

  it('leaves a line alone that ended earlier', () => {
    const pay = typed().set('gone', '2027-01-01').end('gone', '2027-02-28').on('2027-05-10').set('new', '2027-07-01');
    expect(pay.result()).toEqual({ gone: '2027-02-28 REMOVED', new: 'open' });
  });
});

describe('a last day', () => {
  it('ends an open line, and one that would have run to that day or longer', () => {
    expect(typed().set('a', '2027-01-01').end('a', '2027-03-31').result()).toEqual({ a: '2027-03-31 REMOVED' });
    const raise = () => typed().set('a', '2027-01-01').set('raise', '2027-07-01');
    expect(raise().end('a', '2027-03-31').result()).toEqual({ a: '2027-03-31 REMOVED', raise: 'open' });
    expect(raise().end('a', '2027-06-30').result()).toEqual({ a: '2027-06-30 REMOVED', raise: 'open' });
    expect(raise().end('a', '2027-08-31').result()).toEqual({ a: '2027-06-30 REPLACED', raise: 'open' });
  });

  it('counts from when the line was typed, even if the clock says it was ended before', () => {
    const pay = typed().set('a', '2027-01-01').end('a', '2027-03-31');
    pay.row('a').endedAt = new Date(0);
    expect(pay.result()).toEqual({ a: '2027-03-31 REMOVED' });
  });
});

describe('taking a mistake out', () => {
  it('brings back a line with the same start date', () => {
    const pay = typed().on('2027-12-23').set('20000', '2027-10-01').set('200000', '2027-10-01').mistake('200000');
    expect(pay.result()).toEqual({ '20000': 'open', '200000': 'CORRECTED' });
  });

  it('brings back every line it took the place of', () => {
    const pay = typed().set('18000', '2027-01-01').on('2027-10-01').set('20000', '2027-10-01').on('2027-12-23').set('25000', '2027-06-01').mistake('25000');
    expect(pay.result()).toEqual({ '18000': '2027-09-30 REPLACED', '20000': 'open', '25000': 'CORRECTED' });
  });

  it('gives the older line only the days before what was typed later', () => {
    const pay = typed().set('18000', '2027-01-01').on('2027-06-01').set('25000', '2027-06-01').on('2027-10-01').set('20000', '2027-10-01').mistake('25000');
    expect(pay.result()).toEqual({ '18000': '2027-09-30 REPLACED', '25000': 'CORRECTED', '20000': 'open' });
  });

  it('keeps a last day that was typed before the mistake, or for a line it had already cut', () => {
    const before = typed().set('1000', '2027-01-01').end('1000', '2027-12-31').set('1500', '2027-12-01').mistake('1500');
    expect(before.result()).toEqual({ '1000': '2027-12-31 REMOVED', '1500': 'CORRECTED' });
    const cut = typed().set('18000', '2027-01-01').set('raise', '2028-01-01').end('18000', '2027-12-31').mistake('raise');
    expect(cut.result()).toEqual({ '18000': '2027-12-31 REMOVED', raise: 'CORRECTED' });
  });
});

describe('any order of entries', () => {
  /** A small repeatable random generator (mulberry32), so a failing seed can be run again. */
  function randomFrom(seed: number) {
    let state = seed;
    return (below: number) => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
    };
  }
  const start = parseDay('2027-01-01').getTime();
  const dayAt = (index: number) => new Date(start + index * 24 * HOUR_MS);
  const days = Array.from({ length: 60 }, (_, index) => dayAt(index));

  /** Up to 12 steps by the rules of the API: amounts, last days, mistakes and switching the component off. */
  function history(seed: number, afterEach: (pay: Typed) => void = () => undefined) {
    const random = randomFrom(seed);
    const pay = typed().on(formatDay(dayAt(5)));
    const steps = 2 + random(11);
    for (let step = 0; step < steps; step += 1) {
      pay.on(random(4));
      const live = pay.lines().filter((row) => row.endReason !== 'CORRECTED');
      const line = live[random(Math.max(live.length, 1))];
      const kind = random(10);
      if (kind < 5 || !line) {
        pay.set(`${step}`, formatDay(dayAt(random(50))));
      } else if (kind < 7) {
        const lastDay = new Date(line.effectiveFrom.getTime() + random(20) * 24 * HOUR_MS);
        pay.end(line.id, formatDay(line.effectiveTo && line.effectiveTo < lastDay ? line.effectiveTo : lastDay));
      } else if (kind < 9) {
        pay.mistake(line.id);
      } else {
        pay.switchOff(dayAt(random(50)));
      }
      afterEach(pay);
    }
    return { pay, random };
  }
  const seeds = Array.from({ length: 500 }, (_, index) => index + 1);

  it('never pays two lines for one day, nor past a typed last day', () => {
    for (const seed of seeds) {
      history(seed, (pay) => {
        const twice = pay.daily(days).filter((ids) => ids.includes('+'));
        const late = pay.lines().filter((row) => row.endReason !== 'CORRECTED' && row.endedOn && (!row.effectiveTo || row.effectiveTo > row.endedOn));
        expect({ seed, twice, late }).toEqual({ seed, twice: [], late: [] });
      });
    }
  });

  it('typing an amount and taking it out as a mistake changes nothing', () => {
    for (const seed of seeds) {
      const { pay, random } = history(seed);
      const before = pay.lines();
      pay.set('mistake', formatDay(dayAt(random(50)))).mistake('mistake');
      expect({ seed, lines: pay.lines().slice(0, -1) }).toEqual({ seed, lines: before });
    }
  });

  it('nothing comes back after the component was switched off', () => {
    for (const seed of seeds) {
      const { pay, random } = history(seed);
      const lastDay = dayAt(random(50));
      pay.switchOff(lastDay);
      const live = pay.lines().filter((row) => row.endReason !== 'CORRECTED');
      if (live.length) pay.mistake(live[random(live.length)].id);
      const paidLater = pay.lines().filter((row) => paidDays(row, { from: new Date(lastDay.getTime() + 24 * HOUR_MS), to: null }));
      expect({ seed, paidLater }).toEqual({ seed, paidLater: [] });
    }
  });

  it('gives the same answer again, whatever order the rows are read in', () => {
    for (const seed of seeds) {
      const { pay } = history(seed);
      const ends = (rows: PayLineEntry[]) => Object.fromEntries(replayPayLines(rows));
      expect(ends([...pay.entries].reverse())).toEqual(ends(pay.entries));
      // The stored ends are not read back: working them out again from stored rows changes nothing.
      expect(ends(pay.lines())).toEqual(ends(pay.entries));
    }
  });

  it('a new amount is paid from its first day until the next planned change', () => {
    for (const seed of seeds) {
      const { pay, random } = history(seed);
      const from = dayAt(random(50));
      const planned = pay.lines().filter((row) => row.endReason !== 'CORRECTED' && row.effectiveFrom > from && row.effectiveFrom > pay.today);
      const first = planned.reduce<Date | null>((min, row) => (!min || row.effectiveFrom < min ? row.effectiveFrom : min), null);
      const before = pay.daily(days);
      pay.set('new', formatDay(from));
      const expected = days.map((day, index) => (day < from || (first && day >= first) ? before[index] : 'new'));
      expect({ seed, daily: pay.daily(days) }).toEqual({ seed, daily: expected });
      expect(pay.lines().find((row) => row.id === 'new')?.effectiveTo ?? null).toEqual(first && dayBefore(first));
    }
  });
});
