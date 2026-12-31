import { TYPED_MAX } from './typed-limit';

/** What the person typed about a sales order or an invoice, in the few shapes that are unmistakable. `number` is as typed ("42", "SO-00042"). */
export type SalesRequest =
  /** "invoice SO 42": make the invoice for a confirmed sales order (without a number: pick from the ones that are ready). */
  | { type: 'invoice-order'; number?: string }
  /** "confirm SO 42": confirm a draft sales order. */
  | { type: 'confirm-order'; number: string }
  /** "payment status of invoice 42": what has been paid, what is due, and the payments. */
  | { type: 'payment-status'; number: string };

const NUM = String.raw`([a-z]{0,6}-?\d{1,10})`;
const MARK = String.raw`\s*(?:no\.?|number|#)?\s*`;
const INVOICE_WORD = String.raw`invoice`;
/** An invoice's number with the word before it, or a number that says it is one ("INV-00042"). */
const INVOICE_NO = String.raw`(?:${INVOICE_WORD}\s*(?:no\.?|number|#)?\s*([a-z]{0,6}-?\d{1,10})|(inv[-/ ]?\d{1,10}))`;
const ORDER_WORD = String.raw`(?:so|sales\s+orders?)`;

const INVOICE_ORDER = new RegExp(`^(?:(?:please|pls)\\s+)?(?:(?:create|make|raise)\\s+)?(?:an?\\s+)?${INVOICE_WORD}\\s+(?:for\\s+|of\\s+)?(?:the\\s+)?${ORDER_WORD}${MARK}[-]?\\s*${NUM}$`, 'i');
const INVOICE_ORDER_BARE = new RegExp(`^(?:(?:please|pls)\\s+)?(?:(?:create|make|raise)\\s+)?(?:an?\\s+)?${INVOICE_WORD}\\s+(?:for\\s+|of\\s+|from\\s+)?(?:a\\s+|the\\s+)?sales\\s+orders?$`, 'i');
const CONFIRM_ORDER = new RegExp(`^(?:(?:please|pls)\\s+)?confirm\\s+(?:the\\s+)?${ORDER_WORD}${MARK}[-]?\\s*${NUM}$`, 'i');
const STATUS_A = new RegExp(`^(?:payment\\s+(?:status|history)|payments?|status)\\s+(?:of|for|on)\\s+(?:the\\s+)?${INVOICE_NO}$`, 'i');
const STATUS_B = new RegExp(`^(?:has|is|was)\\s+(?:the\\s+)?${INVOICE_NO}\\s+(?:been\\s+)?paid$`, 'i');
const STATUS_C = new RegExp(`^${INVOICE_NO}\\s+(?:payment\\s+)?(?:status|history|payments?)$`, 'i');

/**
 * Understood in code, with no assistant call, and only in these short shapes, so a question the assistant can answer ("how much
 * did Kumar pay last month?") is left to it. A request that is not clearly one of these returns null.
 */
export function parseSalesRequest(text: string): SalesRequest | null {
  // Bounded before any expression runs over it: stripping trailing punctuation is slow on a very long run of it.
  if (text.length > TYPED_MAX) return null;
  const t = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  if (!t || t.length > 100) return null;
  const order = INVOICE_ORDER.exec(t);
  if (order?.[1]) return { type: 'invoice-order', number: order[1] };
  if (INVOICE_ORDER_BARE.test(t)) return { type: 'invoice-order' };
  const confirm = CONFIRM_ORDER.exec(t);
  if (confirm?.[1]) return { type: 'confirm-order', number: confirm[1] };
  const status = STATUS_A.exec(t) ?? STATUS_B.exec(t) ?? STATUS_C.exec(t);
  const number = status?.[1] ?? status?.[2];
  if (number) return { type: 'payment-status', number };
  return null;
}
