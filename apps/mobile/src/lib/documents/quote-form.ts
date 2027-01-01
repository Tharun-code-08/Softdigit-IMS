import type { PickedCustomer } from '@/lib/customer-choice';
import { changedLineProblems, quoteItems, type QuoteItem } from '@/lib/documents/edit-draft';
import { orderItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { describeError, type FieldErrors } from '@/lib/errors';
import { sentWords, type QuoteSendBy } from '@/lib/quotation-actions';
import { classifySaveError } from '@/lib/save-once';

/** The form of a new price quote. Pure rules, tested in quote-form.test.ts. */
export type QuoteForm = {
  /** That of the customer, where the server makes the quote. Before one is picked: the shop that the products are searched in. */
  shopId: string;
  customer: PickedCustomer | null;
  /** YYYY-MM-DD */
  quoteDate: string;
  /** Empty: it has no end. */
  validUntil: string;
  remarks: string;
  lines: SaleLineDraft[];
};
export type QuoteCore = { customerId: string; quoteDate: string; items: QuoteItem[] };
export type QuoteExtras = { validUntil?: string; remarks?: string };
export type QuoteBody = QuoteCore & QuoteExtras;

export const emptyQuote = (shopId: string, today: string): QuoteForm => ({ shopId, customer: null, quoteDate: today, validUntil: '', remarks: '', lines: [] });
export const isEmptyQuote = ({ customer, validUntil, remarks, lines }: QuoteForm): boolean => customer === null && lines.length === 0 && validUntil === '' && remarks.trim() === '';

/** What is missing or wrong, by the fields of the form. The shop is that of the customer, so it is never missing. */
export const quoteProblems = ({ customer, quoteDate, lines }: QuoteForm, arePriced: boolean): FieldErrors => ({
  ...(customer ? {} : { customer: 'Choose the customer' }),
  ...(quoteDate ? {} : { quoteDate: 'Choose a date' }),
  ...changedLineProblems(lines, arePriced),
});

/** What a preview is asked with, or null while something is missing. */
export function quoteCore(form: QuoteForm): QuoteCore | null {
  const { customer, quoteDate, lines } = form;
  const { items } = orderItems(lines);
  return customer && items && Object.keys(quoteProblems(form, true)).length === 0 ? { customerId: customer.id, quoteDate, items: quoteItems(items) } : null;
}

export const quoteExtras = ({ validUntil, remarks }: Pick<QuoteForm, 'validUntil' | 'remarks'>): QuoteExtras => ({
  ...(validUntil ? { validUntil } : {}), ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
});

/** "The customer asked for ₹9,000.00", for one who wants another price, or null. */
export function wishText({ status, customerRequestedTotal }: { status: string; customerRequestedTotal?: number | null }, money: (value: number) => string): string | null {
  if (status !== 'USER_REQUESTED') return null;
  return customerRequestedTotal == null ? 'The customer asked for another price.' : `The customer asked for ${money(customerRequestedTotal)}.`;
}

type Reply = Parameters<typeof sentWords>[1];
/** What became of sending a quote whose new price is saved. `reply`: null when the quote itself says that it was sent. */
export type RepriceEnd = { end: 'sent'; reply: Reply | null } | { end: 'not-sent'; why: string } | { end: 'unknown' };

/** The customer can have answered already. */
const WAS_SENT: ReadonlySet<string | undefined> = new Set(['SENT', 'ACCEPTED', 'CONVERTED']);

/** Sends it, and looks at the quote when that failed: an answer can get lost, and somebody else can have sent it. */
export async function sendRepriced({ send, read }: { send: () => Promise<Reply>; read: () => Promise<{ status: string }> }): Promise<RepriceEnd> {
  try {
    return { end: 'sent', reply: await send() };
  } catch (error) {
    const now = await read().catch(() => null);
    if (WAS_SENT.has(now?.status)) return { end: 'sent', reply: null };
    return classifySaveError(error, false).end === 'unknown' ? { end: 'unknown' } : { end: 'not-sent', why: describeError(error).message };
  }
}

export function repriceWords(end: RepriceEnd, sendBy: QuoteSendBy | undefined): string {
  switch (end.end) {
    case 'sent':
      return end.reply ? sentWords(sendBy, end.reply) : 'The new price is saved, and the quote was sent.';
    case 'not-sent':
      return `The new price is saved, but not sent. ${end.why.replace(/[.\s]*$/, '')}. Send it from the quote.`;
    default:
      return 'The new price is saved. We couldn’t tell whether the quote was sent: look at it before you send it again.';
  }
}
