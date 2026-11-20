import { RazorpayError, razorpayRequest, type RazorpayAccess, type RazorpayCall } from './razorpay-api';

/** The settlement sync's action on a Razorpay connection: the account's statement into its clearing bank account (#195). */
export const RAZORPAY_STATEMENT_ACTION = 'razorpay.statement.import';

const PER_PAGE = 100;
/** The most entries of one kind one run reads; a run reads a stretch that holds no more (see readableWindow), and the next run reads on. */
export const ENTRIES_PER_RUN = 1000;

/** A payout to the merchant's bank: the day's payments less refunds, Razorpay's fees and the GST on them. Amounts are in paise. */
export type RazorpaySettlement = { readonly id: string; readonly amount: number; readonly fees: number; readonly tax: number; readonly utr: string | null; readonly status: string; readonly createdAt: number };
/** Money returned to a customer from a captured payment. */
export type RazorpayRefund = { readonly id: string; readonly paymentId: string; readonly amount: number; readonly status: string; readonly createdAt: number };

/**
 * One kind of entry made from `from` up to `to` (Unix seconds), oldest first, up to ENTRIES_PER_RUN; `more` says the
 * window held more. Razorpay lists newest first a page at a time, so the window is read whole and sorted.
 */
async function collection<T>(access: RazorpayAccess, path: string, from: number, to: number, read: (raw: Record<string, unknown>) => T | null, call: RazorpayCall) {
  const items: T[] = [];
  for (let skip = 0; skip < ENTRIES_PER_RUN; skip += PER_PAGE) {
    const data = await razorpayRequest<{ entity?: unknown; items?: Record<string, unknown>[] }>(access, 'GET', path, { query: { from, to, count: PER_PAGE, skip } }, call);
    if (data?.entity !== 'collection' || !Array.isArray(data.items)) throw new RazorpayError(`Razorpay did not answer with a list of ${path.slice(1)}`, false);
    for (const raw of data.items) {
      const item = read(raw);
      if (item) items.push(item);
    }
    if (data.items.length < PER_PAGE) return { items, more: false };
  }
  return { items, more: true };
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));

export function settlementsBetween(access: RazorpayAccess, from: number, to: number, call: RazorpayCall) {
  return collection<RazorpaySettlement>(
    access,
    '/settlements',
    from,
    to,
    (r) =>
      typeof r.id === 'string' && r.id.startsWith('setl_') && typeof r.created_at === 'number'
        ? { id: r.id, amount: num(r.amount), fees: num(r.fees), tax: num(r.tax), utr: typeof r.utr === 'string' && r.utr ? r.utr : null, status: String(r.status ?? ''), createdAt: r.created_at }
        : null,
    call,
  );
}

export function refundsBetween(access: RazorpayAccess, from: number, to: number, call: RazorpayCall) {
  return collection<RazorpayRefund>(
    access,
    '/refunds',
    from,
    to,
    (r) =>
      typeof r.id === 'string' && r.id.startsWith('rfnd_') && typeof r.created_at === 'number'
        ? { id: r.id, paymentId: typeof r.payment_id === 'string' ? r.payment_id : '', amount: num(r.amount), status: String(r.status ?? ''), createdAt: r.created_at }
        : null,
    call,
  );
}
