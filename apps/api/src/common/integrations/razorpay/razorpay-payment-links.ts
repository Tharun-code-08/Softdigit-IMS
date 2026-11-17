import { RazorpayError, razorpayRequest, type RazorpayAccess, type RazorpayCall } from './razorpay-api';

/** The invoice sync's action on a Razorpay connection: one payment link per unpaid invoice (#195). */
export const RAZORPAY_PAYMENT_LINK_ACTION = 'razorpay.payment-link.sync';
/** An IntegrationLink entity: an invoice (localId) and its open Razorpay payment link (externalId, plink_…). */
export const RAZORPAY_PAYMENT_LINK = 'razorpay:payment-link';

/** Razorpay's limit on a payment link's reference_id. */
export const REFERENCE_ID_MAX = 40;
/** The least a payment link may ask for, in paise (₹1). */
export const MIN_LINK_PAISE = 100;

export type PaymentLinkStatus = 'created' | 'partially_paid' | 'paid' | 'cancelled' | 'expired';

/** A payment link as the adapter keeps it. Amounts are in paise. */
export type PaymentLink = {
  readonly id: string;
  readonly referenceId: string;
  readonly status: PaymentLinkStatus | string;
  readonly amount: number;
  readonly amountPaid: number;
  readonly shortUrl: string;
};

export type PaymentLinkInput = {
  readonly referenceId: string;
  /** In paise. */
  readonly amount: number;
  readonly description: string;
  readonly customer?: { readonly name?: string; readonly email?: string; readonly contact?: string };
  /** Whether Razorpay itself texts or emails the link to the customer, and reminds them. */
  readonly notify: { readonly sms: boolean; readonly email: boolean };
  /** Unix seconds; Razorpay needs it at least 15 minutes ahead. */
  readonly expireBy?: number;
  readonly notes: Readonly<Record<string, string>>;
};

type RawLink = { id?: unknown; reference_id?: unknown; status?: unknown; amount?: unknown; amount_paid?: unknown; short_url?: unknown };

function asLink(raw: RawLink | null | undefined): PaymentLink {
  if (!raw || typeof raw.id !== 'string' || !raw.id.startsWith('plink_')) throw new RazorpayError('Razorpay did not answer with a payment link', false);
  return {
    id: raw.id,
    referenceId: typeof raw.reference_id === 'string' ? raw.reference_id : '',
    status: typeof raw.status === 'string' ? raw.status : '',
    amount: typeof raw.amount === 'number' ? raw.amount : Number(raw.amount ?? 0),
    amountPaid: typeof raw.amount_paid === 'number' ? raw.amount_paid : Number(raw.amount_paid ?? 0),
    shortUrl: typeof raw.short_url === 'string' ? raw.short_url : '',
  };
}

/** A link still waiting for its money: Razorpay may cancel it. */
export const isOpen = (status: string) => status === 'created' || status === 'partially_paid';

/**
 * The reference of an invoice's nth link. Razorpay keeps a reference_id unique in the
 * account, so a create sent twice (a retry after a lost answer, two runs at once) makes
 * one link: the second is refused and the first found by its reference. A new link for
 * the same invoice (its amount changed) takes the next generation.
 */
export function linkReference(invoiceId: string, generation: number): string {
  const ref = generation <= 1 ? invoiceId : `${invoiceId}.${generation}`;
  if (ref.length > REFERENCE_ID_MAX) throw new RazorpayError(`reference ${ref} is longer than Razorpay's ${REFERENCE_ID_MAX} characters`, false);
  return ref;
}

/** The link made with this reference, if there is one. */
export async function findLinkByReference(access: RazorpayAccess, referenceId: string, call: RazorpayCall): Promise<PaymentLink | null> {
  const data = await razorpayRequest<{ payment_links?: RawLink[] }>(access, 'GET', '/payment_links', { query: { reference_id: referenceId } }, call);
  const found = (data?.payment_links ?? []).filter((l) => l?.reference_id === referenceId);
  return found.length ? asLink(found[0]) : null;
}

/**
 * Makes the link, or finds the one an earlier attempt made under the same reference.
 * Partial payments are off: the link asks for the invoice's balance in one payment.
 */
export async function createOrFindLink(access: RazorpayAccess, input: PaymentLinkInput, call: RazorpayCall): Promise<{ link: PaymentLink; made: boolean }> {
  const body = {
    amount: input.amount,
    currency: 'INR',
    accept_partial: false,
    reference_id: input.referenceId,
    description: input.description.slice(0, 2048),
    ...(input.customer && Object.keys(input.customer).length ? { customer: input.customer } : {}),
    notify: { sms: input.notify.sms, email: input.notify.email },
    reminder_enable: input.notify.sms || input.notify.email,
    ...(input.expireBy ? { expire_by: input.expireBy } : {}),
    notes: input.notes,
  };
  try {
    return { link: asLink(await razorpayRequest<RawLink>(access, 'POST', '/payment_links', { body }, call)), made: true };
  } catch (err) {
    // A reference already used: the link an earlier attempt made. Anything else stands.
    if (!(err instanceof RazorpayError) || err.status !== 400) throw err;
    const earlier = await findLinkByReference(access, input.referenceId, call);
    if (!earlier) throw err;
    return { link: earlier, made: false };
  }
}

export async function getLink(access: RazorpayAccess, id: string, call: RazorpayCall): Promise<PaymentLink> {
  return asLink(await razorpayRequest<RawLink>(access, 'GET', `/payment_links/${encodeURIComponent(id)}`, {}, call));
}

/**
 * Cancels an open link. A link paid or expired meanwhile cannot be cancelled: Razorpay
 * refuses, and the link as it now is is answered instead, so the caller sees why.
 */
export async function cancelLink(access: RazorpayAccess, id: string, call: RazorpayCall): Promise<PaymentLink> {
  try {
    return asLink(await razorpayRequest<RawLink>(access, 'POST', `/payment_links/${encodeURIComponent(id)}/cancel`, {}, call));
  } catch (err) {
    if (!(err instanceof RazorpayError) || err.status !== 400) throw err;
    const now = await getLink(access, id, call);
    if (isOpen(now.status)) throw err;
    return now;
  }
}
