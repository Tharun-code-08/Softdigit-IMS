import { TYPED_MAX } from './typed-limit';

/** "receive PO 42" / "receive goods": the person wants to receive goods against a purchase order. `number` is set when they named the order. */
export type ReceiveRequest = { number?: string };

const WITH_NUMBER = /^(?:(?:please|pls)\s+)?receive\s+(?:the\s+)?(?:goods\s+)?(?:(?:for|against|of|on)\s+)?(?:the\s+)?(?:po|purchase\s+order)\s*(?:no\.?|number|#|-)?\s*([a-z]{0,6}-?\d{1,10})\s*[.!]?$/i;
const BARE = /^(?:(?:please|pls)\s+)?receive\s+goods\s*[.!]?$/i;

/**
 * Understood in code, with no assistant call. Only the short, unmistakable forms: "receive PO 42", "receive goods for PO-00042",
 * "receive goods". A longer sentence ("I want to receive goods against a purchase order") is left to the assistant, which is also
 * what the menu falls back to when the form cannot be offered, so the two can never hand the same text back and forth.
 */
export function parseReceiveRequest(text: string): ReceiveRequest | null {
  if (text.length > TYPED_MAX) return null;
  const t = text.trim().replace(/\s+/g, ' ');
  const m = WITH_NUMBER.exec(t);
  if (m?.[1]) return { number: m[1].replace(/^po-?/i, '') || m[1] };
  return BARE.test(t) ? {} : null;
}
