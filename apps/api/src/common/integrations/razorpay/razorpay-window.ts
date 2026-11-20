import { RazorpayError, razorpayRequest, type RazorpayAccess, type RazorpayCall } from './razorpay-api';

/** The stretch of time one run reads, and where the next run carries on. Times are Unix seconds. */
export type RazorpayWindow = {
  /** Where each listed kind is read from, by its path: as much of its look back as fits in one run's read. */
  readonly from: Readonly<Record<string, number>>;
  /** Every kind is read up to here (inclusive). */
  readonly to: number;
  /** Where the run moves its cursor once it has read the window. */
  readonly cursor: number;
  /** The window stopped short of where the run meant to read up to: the next run should follow at once. */
  readonly more: boolean;
};

/** How finely a look back is cut down to what one run reads. */
export const LOOKBACK_PRECISION_SECONDS = 60;

/** True when Razorpay lists more than `limit` entries at `path` made from `from` to `to` (inclusive): is there one past the limit? */
async function holdsMoreThan(access: RazorpayAccess, path: string, from: number, to: number, limit: number, call: RazorpayCall): Promise<boolean> {
  const data = await razorpayRequest<{ entity?: unknown; items?: unknown[] }>(access, 'GET', path, { query: { from, to, count: 1, skip: limit } }, call);
  if (data?.entity !== 'collection' || !Array.isArray(data.items)) throw new RazorpayError(`Razorpay did not answer with a list of ${path.slice(1)}`, false);
  return data.items.length > 0;
}

/**
 * The latest end, from `from` and halving down from `to`, at which no listed kind holds more than `limit` entries;
 * `from` itself when even that one second holds more. `overAtTo` says the window up to `to` is already known to hold more.
 */
async function readableEnd(access: RazorpayAccess, paths: readonly string[], from: number, to: number, limit: number, call: RazorpayCall, overAtTo = false): Promise<number> {
  let end = to;
  let known = overAtTo;
  const over = async () => {
    if (known) {
      known = false;
      return true;
    }
    for (const path of paths) if (await holdsMoreThan(access, path, from, end, limit, call)) return true;
    return false;
  };
  while (end > from && (await over())) end = from + Math.floor((end - from) / 2);
  return end;
}

/**
 * The earliest start, no earlier than `earliest`, from which one kind holds no more than `limit` entries up to `end`,
 * to within LOOKBACK_PRECISION_SECONDS. Starting at `latest` is known to fit, and at `earliest` known not to.
 */
async function earliestStart(access: RazorpayAccess, path: string, earliest: number, latest: number, end: number, limit: number, call: RazorpayCall): Promise<number> {
  let lo = earliest;
  let hi = latest;
  while (hi - lo > LOOKBACK_PRECISION_SECONDS) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (await holdsMoreThan(access, path, mid, end, limit, call)) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * What one run reads (#195). Razorpay lists entries newest first, a page at a time, and never says how many a window
 * holds, so a run that read only a busy window's first pages would get its newest entries and never its oldest.
 * A run therefore reads only what it can read whole, oldest first, with one request per kind per question asked
 * ("is there an entry past the limit?"):
 *
 * - Most runs: the whole window, from `lookback` before the cursor up to `to`, holds no more than `limit` entries of
 *   each kind, and is read as it is.
 * - Otherwise, first the stretch from the cursor that does fit (up to `to`, or the latest earlier end found by
 *   halving), so every run gets further; the cursor moves to its end and the next run carries on at once.
 * - Then, for each kind, as much of its look back before that stretch as still fits, cut from the far end. The look
 *   back is read again for entries that changed after they were first read (a payment captured later, a settlement
 *   processed later), so a busy kind (payments) keeps the most recent part of its look back, and a quiet one
 *   (settlements, refunds) keeps all of it.
 * - Should a single second ever hold more than `limit` entries, a run reads the first `limit` of them and moves past it.
 */
export async function readableWindow(
  access: RazorpayAccess,
  paths: readonly string[],
  opts: { readonly start: number; readonly lookback: number; readonly to: number; readonly limit: number },
  call: RazorpayCall,
): Promise<RazorpayWindow> {
  const { start, lookback, to, limit } = opts;
  // New entries begin at the cursor (or at `to`, when a sync made a moment ago has a cursor newer than it).
  const fresh = Math.max(0, Math.min(start, to));
  const lookFrom = Math.max(0, start - lookback);
  const all = (at: number) => Object.fromEntries(paths.map((p) => [p, at]));
  // A cursor reset to a time more than the look back ahead: nothing to read yet, and the cursor stays.
  if (lookFrom > to) return { from: all(to), to, cursor: start, more: false };

  const fitsWhole = new Map<string, boolean>();
  for (const path of paths) fitsWhole.set(path, !(await holdsMoreThan(access, path, lookFrom, to, limit, call)));
  if ([...fitsWhole.values()].every(Boolean)) return { from: all(lookFrom), to, cursor: to, more: false };

  // The stretch from the cursor that fits: when there is no look back, the window just asked about is that stretch.
  const end = await readableEnd(access, paths, fresh, to, limit, call, lookFrom >= fresh);
  const from: Record<string, number> = {};
  for (const path of paths) {
    // A kind that fit up to `to` fits up to `end` too; so may one whose excess lay after `end`.
    if (fitsWhole.get(path) || lookFrom >= fresh || (end < to && !(await holdsMoreThan(access, path, lookFrom, end, limit, call)))) from[path] = lookFrom;
    // Otherwise it keeps the part of its look back that fits.
    else from[path] = await earliestStart(access, path, lookFrom, fresh, end, limit, call);
  }
  const more = end < to;
  // Every run gets further, even past a second that holds more than a run reads.
  const cursor = more ? Math.max(end, Math.min(start, to - 1) + 1) : to;
  return { from, to: end, cursor, more };
}
