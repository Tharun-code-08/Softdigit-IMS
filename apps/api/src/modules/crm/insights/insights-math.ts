/**
 * Estimates from past sales (#1098): plain arithmetic somebody can follow, no model. Each one is also worked out as
 * it would have been in the past, from what was there then, and put beside what really happened. Without enough past
 * there is no estimate.
 */
export type Month = { month: string; value: number };
/** What one customer bought on one day. `day` counts days since 1970. */
export type Purchase = { customerId: string; day: number; value: number };

const mean = (list: number[]) => list.reduce((sum, one) => sum + one, 0) / list.length;
export function median(list: number[]): number {
  const sorted = [...list].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}
const round = (value: number, places = 0) => Math.round(value * 10 ** places) / 10 ** places;
/** A share in per cent, or null of nobody. */
const share = (part: number, of: number) => (of === 0 ? null : round((part / of) * 100));

// ── Sales of the next month ─────────────────────────────────────────────────

/** Months of past sales the first check needs before it, and how many months are checked. */
const LEARN = 3;
const CHECKED = 6;

/**
 * The average of the three months before, times how this month went against its own three months before a year ago.
 * The season is kept between a half and the double, so that one odd month does not run away with it.
 */
export function nextMonth(past: number[]): number {
  const level = mean(past.slice(-3));
  const lastYear = past.at(-12);
  const before = past.slice(-15, -12);
  const season = before.length === 3 && mean(before) > 0 ? Math.min(2, Math.max(0.5, lastYear! / mean(before))) : 1;
  return level * season;
}

/** How far off, in per cent of what it was; half of the months were closer than this. */
const missed = (pairs: { said: number; was: number }[]) => {
  const real = pairs.filter((one) => one.was > 0);
  return real.length === 0 ? null : round(median(real.map((one) => (Math.abs(one.said - one.was) / one.was) * 100)));
};

export type SalesForecast =
  | { enough: false; months: number }
  | { enough: true; month: string; value: number; missed: number | null; simpleMissed: number | null; past: { month: string; said: number; was: number }[] };

/** `months`: whole months without a gap, the oldest first. `month`: the one that is running. */
export function forecastSales(months: Month[], month: string): SalesForecast {
  // The shop began when it first sold something: the empty months before say nothing.
  const start = months.findIndex((one) => one.value > 0);
  const real = start < 0 ? [] : months.slice(start);
  if (real.length < LEARN + CHECKED) return { enough: false, months: real.length };
  const values = real.map((one) => one.value);
  const checks = Array.from({ length: CHECKED }, (_, i) => values.length - CHECKED + i);
  const past = checks.map((at) => ({ month: real[at]!.month, said: round(nextMonth(values.slice(0, at)), 2), was: values[at]! }));
  // Beside it the simplest guess there is: the same as the month before.
  return { enough: true, month, value: round(nextMonth(values), 2), missed: missed(past), simpleMissed: missed(checks.map((at) => ({ said: values[at - 1]!, was: values[at]! }))), past };
}

// ── Customers at risk ───────────────────────────────────────────────────────

/** Purchases somebody needs before they have a habit. */
const HABIT = 4;
/** Longer away than this many times their usual gap. */
const AWAY = 2;
/** How far back the check goes, and how long somebody then had to come back. */
const BACK = 90;
const FEW = 20;

export type Regular = { customerId: string; usualGap: number; away: number; atRisk: boolean };

const byCustomer = (rows: Purchase[]) => {
  const map = new Map<string, Purchase[]>();
  for (const row of rows) {
    const list = map.get(row.customerId);
    if (list) list.push(row);
    else map.set(row.customerId, [row]);
  }
  return map;
};

/** Customers with a habit, as they stood at the end of `today`. */
export function regulars(rows: Purchase[], today: number): Regular[] {
  return [...byCustomer(rows.filter((row) => row.day <= today))].flatMap(([customerId, list]) => {
    const days = [...new Set(list.map((one) => one.day))].sort((a, b) => a - b);
    if (days.length < HABIT) return [];
    // Somebody who comes daily is not missed after two days.
    const usualGap = Math.max(7, median(days.slice(1).map((day, i) => day - days[i]!)));
    const away = today - days.at(-1)!;
    // Long gone is not "at risk" any more, and would only make the check look good.
    if (away > 365) return [];
    return [{ customerId, usualGap: round(usualGap), away, atRisk: away > usualGap * AWAY }];
  });
}

export type RiskCheck = { enough: false; marked: number; others: number } | { enough: true; marked: number; stayedAway: number | null; others: number; othersStayedAway: number | null };

/** Who would have been marked 90 days ago, and how many of them did not come back since, beside the others. */
export function checkRisk(rows: Purchase[], today: number): RiskCheck {
  const then = regulars(rows, today - BACK);
  const since = new Set(rows.filter((row) => row.day > today - BACK && row.day <= today).map((row) => row.customerId));
  const [marked, others] = [then.filter((one) => one.atRisk), then.filter((one) => !one.atRisk)];
  if (marked.length < FEW || others.length < FEW) return { enough: false, marked: marked.length, others: others.length };
  const gone = (list: Regular[]) => share(list.filter((one) => !since.has(one.customerId)).length, list.length);
  return { enough: true, marked: marked.length, stayedAway: gone(marked), others: others.length, othersStayedAway: gone(others) };
}

// ── What a new customer is worth in a year ──────────────────────────────────

const YEAR = 365;
const FIRST = 90;

/** Customers who first bought in these days: what they spent on average in their first 90 days and in their first year. */
function cohort(rows: Purchase[], from: number, to: number) {
  const groups = [...byCustomer(rows).values()].flatMap((list) => {
    const first = Math.min(...list.map((one) => one.day));
    if (first < from || first >= to) return [];
    const until = (days: number) => list.filter((one) => one.day < first + days).reduce((sum, one) => sum + one.value, 0);
    return [{ early: until(FIRST), year: until(YEAR) }];
  });
  return { people: groups.length, early: groups.length ? mean(groups.map((one) => one.early)) : 0, year: groups.length ? mean(groups.map((one) => one.year)) : 0 };
}

export type Worth = { enough: false; people: number } | { enough: true; people: number; early: number; year: number; check: { said: number; was: number } | null };

/**
 * What the customers of the year before last spent in their first year. The check: from the group a year older, how
 * much the first 90 days grew to in a year; from the first 90 days of this group, what one would have said then.
 * `since`: the first day the figures go back to. Whoever bought on it may have bought before too.
 */
export function worth(rows: Purchase[], today: number, since: number): Worth {
  const group = cohort(rows, Math.max(today - 2 * YEAR, since + YEAR), today - YEAR);
  if (group.people < FEW) return { enough: false, people: group.people };
  const older = cohort(rows, Math.max(today - 3 * YEAR, since + YEAR), today - 2 * YEAR);
  const check = older.people >= FEW && older.early > 0 ? { said: round((group.early * older.year) / older.early), was: round(group.year) } : null;
  return { enough: true, people: group.people, early: round(group.early), year: round(group.year), check };
}

// ── Coming back ─────────────────────────────────────────────────────────────

export type Pattern = { category: string; customers: number; again: number | null; usualGap: number | null };

/** For each category: how many bought it, how many of them again within half a year, and after how many days as a rule. */
export function patterns(rows: (Purchase & { category: string })[], today: number): Pattern[] {
  const HALF = 182;
  const categories = new Map<string, Purchase[]>();
  for (const row of rows) {
    const list = categories.get(row.category);
    if (list) list.push(row);
    else categories.set(row.category, [row]);
  }
  return [...categories].flatMap(([category, list]) => {
    const gaps: number[] = [];
    let [asked, again] = [0, 0];
    const groups = byCustomer(list);
    for (const bought of groups.values()) {
      const days = [...new Set(bought.map((one) => one.day))].sort((a, b) => a - b);
      // Only those who have had the half year.
      if (days[0]! <= today - HALF) {
        asked += 1;
        if (days[1] !== undefined && days[1] - days[0]! <= HALF) again += 1;
      }
      for (let i = 1; i < days.length; i += 1) gaps.push(days[i]! - days[i - 1]!);
    }
    return asked < FEW ? [] : [{ category, customers: groups.size, again: share(again, asked), usualGap: gaps.length >= FEW ? round(median(gaps)) : null }];
  }).sort((a, b) => b.customers - a.customers).slice(0, 20);
}

// ── Stages ──────────────────────────────────────────────────────────────────

export type StageCheck = { key: string; name: string; chance: number; closed: number; won: number | null };
/** The chance the shop set for a stage, beside how many of the closed deals that stood in it were won. */
export const stageCheck = (stages: { key: string; name: string; chance: number }[], counts: { stageKey: string; closed: number; won: number }[]): StageCheck[] =>
  stages.map((stage) => {
    const found = counts.find((one) => one.stageKey === stage.key);
    return { ...stage, closed: found?.closed ?? 0, won: found && found.closed >= FEW ? share(found.won, found.closed) : null };
  });
