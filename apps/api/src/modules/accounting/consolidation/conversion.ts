import { Prisma } from '@prisma/client';
import type { AccountTotals } from '../reports/gl-balances.service';
import { toBase } from '../fx/exchange-rates';

const ZERO = new Prisma.Decimal(0);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1 Apr 2024" for a message. */
export function dayText(d: Date): string {
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** One of the parent's exchange rates: group currency units per one unit of a company's currency. */
export type GroupRate = { rateDate: Date; rate: Prisma.Decimal };

/** No rate on or before a day a report needs one for. */
export class MissingGroupRate extends Error {
  constructor(
    readonly currency: string,
    readonly date: Date,
  ) {
    super(`No ${currency} rate on or before ${dayText(date)}`);
  }
}

/**
 * The parent's rates for one currency (accounting roadmap 2, slice 10.2c). A day uses the latest rate on or before
 * it; before the first rate there is none, and the report is refused rather than guessing (never 1).
 */
export class RateTable {
  private readonly rows: GroupRate[];
  /** Rates looked up so far, by rate date: what the report says it used. */
  readonly used = new Map<string, GroupRate>();

  constructor(
    readonly currency: string,
    rows: GroupRate[],
  ) {
    this.rows = [...rows].sort((a, b) => a.rateDate.getTime() - b.rateDate.getTime());
  }

  /** Throws when any of the days has no rate: the earliest such day, so one new rate fixes it. */
  check(days: Date[]): void {
    if (!days.length) return;
    const earliest = days.reduce((a, b) => (b < a ? b : a));
    if (!this.rows.length || earliest < this.rows[0].rateDate) throw new MissingGroupRate(this.currency, earliest);
  }

  on(day: Date, record = true): GroupRate {
    let lo = 0;
    let hi = this.rows.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.rows[mid].rateDate <= day) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (found < 0) throw new MissingGroupRate(this.currency, day);
    const rate = this.rows[found];
    if (record) this.used.set(rate.rateDate.toISOString().slice(0, 10), rate);
    return rate;
  }
}

const convert = (amount: Prisma.Decimal, rate: Prisma.Decimal) => toBase(amount, rate);

/** Totals with both sides converted at one rate (each rounded to the cent). */
export function convertTotals(totals: Map<string, AccountTotals>, rate: Prisma.Decimal): Map<string, AccountTotals> {
  return new Map([...totals].map(([id, t]) => [id, { debit: convert(t.debit, rate), credit: convert(t.credit, rate) }]));
}

/**
 * Balances at the start and end of a range, converted: the opening at the start rate, the range's movement at the end
 * rate, and the opening's change in value from the start rate to the end rate on the side it falls. The closing then
 * reads as the balance at the end rate, and the movement columns stay what was posted.
 */
export function convertBalances(
  before: Map<string, AccountTotals>,
  through: Map<string, AccountTotals>,
  startRate: Prisma.Decimal,
  endRate: Prisma.Decimal,
): { before: Map<string, AccountTotals>; through: Map<string, AccountTotals> } {
  const outBefore = new Map<string, AccountTotals>();
  const outThrough = new Map<string, AccountTotals>();
  for (const id of new Set([...before.keys(), ...through.keys()])) {
    const b = before.get(id) ?? { debit: ZERO, credit: ZERO };
    const t = through.get(id) ?? { debit: ZERO, credit: ZERO };
    const ob = { debit: convert(b.debit, startRate), credit: convert(b.credit, startRate) };
    const opening = b.debit.sub(b.credit);
    // The closing at the end rate less the opening at the start rate less the movement at the end rate.
    const closing = convert(opening.add(t.debit.sub(b.debit)).sub(t.credit.sub(b.credit)), endRate);
    const md = convert(t.debit.sub(b.debit), endRate);
    const mc = convert(t.credit.sub(b.credit), endRate);
    const change = closing.sub(ob.debit.sub(ob.credit)).sub(md.sub(mc));
    outBefore.set(id, ob);
    outThrough.set(id, {
      debit: ob.debit.add(md).add(change.gt(0) ? change : ZERO),
      credit: ob.credit.add(mc).add(change.lt(0) ? change.neg() : ZERO),
    });
  }
  return { before: outBefore, through: outThrough };
}

/** One account's ledger lines on one day (year-end closing left out). */
export type DayTotals = { accountId: string; day: Date; debit: Prisma.Decimal; credit: Prisma.Decimal };

/** One line of a year-end closing entry. */
export type ClosingLine = { voucherId: string; accountId: string; rootType: string; day: Date; debit: Prisma.Decimal; credit: Prisma.Decimal };

/** Movements converted day by day, each at that day's rate, summed per account. */
export function convertDays(days: DayTotals[], rates: RateTable): Map<string, AccountTotals> {
  const out = new Map<string, AccountTotals>();
  for (const d of days) {
    const { rate } = rates.on(d.day);
    const t = out.get(d.accountId) ?? { debit: ZERO, credit: ZERO };
    out.set(d.accountId, { debit: t.debit.add(convert(d.debit, rate)), credit: t.credit.add(convert(d.credit, rate)) });
  }
  return out;
}

/**
 * Income, expense and equity balances through a day, converted: every day's movement at that day's rate. A year-end
 * closing entry moves each income and expense account's converted balance as it stands (in proportion to what it
 * closes), so a closed year leaves nothing behind on those accounts, and its retained-profit line takes the other side.
 * Its other lines go at the day's rate.
 */
export function convertHistory(days: DayTotals[], closings: ClosingLine[], rates: RateTable): Map<string, AccountTotals> {
  const out = new Map<string, AccountTotals>();
  const local = new Map<string, Prisma.Decimal>();
  const converted = new Map<string, Prisma.Decimal>();
  const post = (accountId: string, localAmount: Prisma.Decimal, amount: Prisma.Decimal, sides?: { debit: Prisma.Decimal; credit: Prisma.Decimal }) => {
    const t = out.get(accountId) ?? { debit: ZERO, credit: ZERO };
    const add = sides ?? (amount.gte(0) ? { debit: amount, credit: ZERO } : { debit: ZERO, credit: amount.neg() });
    out.set(accountId, { debit: t.debit.add(add.debit), credit: t.credit.add(add.credit) });
    local.set(accountId, (local.get(accountId) ?? ZERO).add(localAmount));
    converted.set(accountId, (converted.get(accountId) ?? ZERO).add(amount));
  };

  const byDay = new Map<number, { days: DayTotals[]; vouchers: Map<string, ClosingLine[]> }>();
  const slot = (day: Date) => {
    const key = day.getTime();
    let s = byDay.get(key);
    if (!s) byDay.set(key, (s = { days: [], vouchers: new Map() }));
    return s;
  };
  for (const d of days) slot(d.day).days.push(d);
  for (const l of closings) {
    const s = slot(l.day);
    s.vouchers.set(l.voucherId, [...(s.vouchers.get(l.voucherId) ?? []), l]);
  }

  for (const key of [...byDay.keys()].sort((a, b) => a - b)) {
    const s = byDay.get(key)!;
    for (const d of s.days) {
      const { rate } = rates.on(d.day);
      const debit = convert(d.debit, rate);
      const credit = convert(d.credit, rate);
      post(d.accountId, d.debit.sub(d.credit), debit.sub(credit), { debit, credit });
    }
    // Closing entries after the day's other lines: they close what the year came to.
    for (const voucherId of [...s.vouchers.keys()].sort()) {
      const lines = s.vouchers.get(voucherId)!;
      const { rate } = rates.on(new Date(key));
      const amounts = lines.map((l) => {
        const amount = l.debit.sub(l.credit);
        if (l.rootType !== 'INCOME' && l.rootType !== 'EXPENSE') return convert(amount, rate);
        const balance = local.get(l.accountId) ?? ZERO;
        return balance.eq(0) ? convert(amount, rate) : (converted.get(l.accountId) ?? ZERO).mul(amount).div(balance).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      });
      // The largest equity line (retained profit) takes what keeps the entry's converted lines balanced.
      let balancing = -1;
      lines.forEach((l, i) => {
        if (l.rootType === 'EQUITY' && (balancing < 0 || l.debit.sub(l.credit).abs().gt(lines[balancing].debit.sub(lines[balancing].credit).abs()))) balancing = i;
      });
      if (balancing >= 0) {
        const others = amounts.reduce((a, b, i) => (i === balancing ? a : a.add(b)), ZERO);
        amounts[balancing] = others.neg();
      }
      lines.forEach((l, i) => post(l.accountId, l.debit.sub(l.credit), amounts[i]));
    }
  }
  return out;
}
