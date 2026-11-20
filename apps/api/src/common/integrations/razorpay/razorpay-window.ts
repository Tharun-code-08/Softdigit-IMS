import { RazorpayError, razorpayRequest, type RazorpayAccess, type RazorpayCall } from './razorpay-api';

/** The stretch of time one run reads, and where the next run carries on. Times are Unix seconds. */
export type RazorpayWindow = {
  /** Read from here… */
  readonly from: number;
  /** …up to here, both inclusive. Every entry made in between fits in one run's read. */
  readonly to: number;
  /** Where the run moves its cursor once it has read the window. */
  readonly cursor: number;
  /** The window stopped short of where the run meant to read up to: the next run should follow at once. */
  readonly more: boolean;
};

/** True when Razorpay lists more than `limit` entries at `path` made from `from` to `to`: is there one past the limit? */
async function holdsMoreThan(access: RazorpayAccess, path: string, from: number, to: number, limit: number, call: RazorpayCall): Promise<boolean> {
  const data = await razorpayRequest<{ entity?: unknown; items?: unknown[] }>(access, 'GET', path, { query: { from, to, count: 1, skip: limit } }, call);
  if (data?.entity !== 'collection' || !Array.isArray(data.items)) throw new RazorpayError(`Razorpay did not answer with a list of ${path.slice(1)}`, false);
  return data.items.length > 0;
}

/** The latest end, from `from` and halving down from `to`, at which no listed kind holds more than `limit` entries. */
async function readableEnd(access: RazorpayAccess, paths: readonly string[], from: number, to: number, limit: number, call: RazorpayCall): Promise<number> {
  let end = to;
  const over = async () => {
    for (const path of paths) if (await holdsMoreThan(access, path, from, end, limit, call)) return true;
    return false;
  };
  while (end > from && (await over())) end = from + Math.floor((end - from) / 2);
  return end;
}

/**
 * What one run reads (#195). Razorpay lists entries newest first, a page at a time, and never says how many a window
 * holds, so a run that read only a busy window's first pages would get its newest entries and never its oldest. A run
 * therefore reads a stretch it can read whole, oldest first: from `lookback` before its cursor, and up to `to` or, when
 * that holds more than `limit` entries of any listed kind, up to the latest earlier end that does not (found by halving,
 * one request per kind and halving). It then moves its cursor to the end of what it read, and the next run carries on
 * from there at once. Each stretch is read whole, so nothing in it is skipped.
 *
 * - The look back is read again for entries that changed after they were read (a payment captured later, a refund
 *   processed later). When the look back alone holds more than a run reads, a run reads on from its cursor instead, so
 *   every run gets further.
 * - Should a single second ever hold more than `limit` entries, a run reads the first `limit` of them and moves past it.
 */
export async function readableWindow(
  access: RazorpayAccess,
  paths: readonly string[],
  opts: { readonly start: number; readonly lookback: number; readonly to: number; readonly limit: number },
  call: RazorpayCall,
): Promise<RazorpayWindow> {
  const { start, lookback, to, limit } = opts;
  let from = Math.max(0, start - lookback);
  let end = await readableEnd(access, paths, from, to, limit, call);
  if (lookback > 0 && end < to && end <= start) {
    from = Math.max(0, Math.min(start, to));
    end = await readableEnd(access, paths, from, to, limit, call);
  }
  const more = end < to;
  // Every run gets further, even past a second that holds more than a run reads.
  const cursor = more ? Math.max(end, Math.min(start, to - 1) + 1) : to;
  return { from, to: end, cursor, more };
}
