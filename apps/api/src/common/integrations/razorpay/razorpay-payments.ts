import { RazorpayError, razorpayRequest, type RazorpayAccess, type RazorpayCall } from './razorpay-api';

/** The payment sync's action on a Razorpay connection: captured payments in, against their invoices (#195). */
export const RAZORPAY_PAYMENTS_ACTION = 'razorpay.payments.import';
/** An IntegrationLink entity: a payment receipt here (localId) and the Razorpay payment it records (externalId, pay_…). */
export const RAZORPAY_PAYMENT = 'razorpay:payment';

/** The most Razorpay returns per page of payments. */
export const PAYMENTS_PER_PAGE = 100;
/** The most payments one run reads; a run reads a stretch that holds no more (see readableWindow), and the next run reads on. */
export const PAYMENTS_PER_RUN = 1000;

/** A payment as the import reads it. Amounts are in paise; times are Unix seconds. */
export type RazorpayPayment = {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: string;
  readonly method: string;
  readonly createdAt: number;
  readonly notes: Readonly<Record<string, string>>;
};

type RawPayment = { id?: unknown; amount?: unknown; currency?: unknown; status?: unknown; method?: unknown; created_at?: unknown; notes?: unknown };

function asPayment(raw: RawPayment): RazorpayPayment | null {
  if (typeof raw?.id !== 'string' || !raw.id.startsWith('pay_') || typeof raw.created_at !== 'number') return null;
  // Razorpay sends notes as an object, or as an empty array when there are none.
  const notes = raw.notes && typeof raw.notes === 'object' && !Array.isArray(raw.notes) ? (raw.notes as Record<string, unknown>) : {};
  return {
    id: raw.id,
    amount: Number(raw.amount ?? 0),
    currency: typeof raw.currency === 'string' ? raw.currency : '',
    status: typeof raw.status === 'string' ? raw.status : '',
    method: typeof raw.method === 'string' ? raw.method : '',
    createdAt: raw.created_at,
    notes: Object.fromEntries(Object.entries(notes).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
  };
}

/**
 * The account's payments made from `from` up to `to` (Unix seconds, both inclusive), oldest first,
 * up to PAYMENTS_PER_RUN. Razorpay lists newest first a page at a time, so the window is read whole
 * and sorted; `more` says the window held more than one run reads.
 */
export async function paymentsBetween(access: RazorpayAccess, from: number, to: number, call: RazorpayCall): Promise<{ payments: RazorpayPayment[]; more: boolean }> {
  const payments: RazorpayPayment[] = [];
  for (let skip = 0; skip < PAYMENTS_PER_RUN; skip += PAYMENTS_PER_PAGE) {
    const data = await razorpayRequest<{ entity?: unknown; items?: RawPayment[] }>(access, 'GET', '/payments', { query: { from, to, count: PAYMENTS_PER_PAGE, skip } }, call);
    if (data?.entity !== 'collection' || !Array.isArray(data.items)) throw new RazorpayError('Razorpay did not answer with a list of payments', false);
    for (const raw of data.items) {
      const payment = asPayment(raw);
      if (payment) payments.push(payment);
    }
    if (data.items.length < PAYMENTS_PER_PAGE) return { payments: payments.sort(byTime), more: false };
  }
  return { payments: payments.sort(byTime), more: true };
}

const byTime = (a: RazorpayPayment, b: RazorpayPayment) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

export async function getPayment(access: RazorpayAccess, id: string, call: RazorpayCall): Promise<RazorpayPayment> {
  const payment = asPayment(await razorpayRequest<RawPayment>(access, 'GET', `/payments/${encodeURIComponent(id)}`, {}, call));
  if (!payment) throw new RazorpayError(`Razorpay did not answer with payment ${id}`, false);
  return payment;
}
