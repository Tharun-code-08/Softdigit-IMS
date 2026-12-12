import type { DraftAction } from './reading-draft';
import type { MatchedReading, ReadingKind } from './reading.types';

/**
 * What to do with a photo that was just read, decided in code so the usual cases cost nothing more than the reading
 * and never depend on how a chat model words things:
 *  - `draft`: the paper says what it is (a purchase order, a product list), or the person said ("make a PO");
 *  - `ask`: it is a list that could be either, so the person is asked with two buttons;
 *  - `chat`: anything else (a question about the paper, a bill, a stock sheet): the chat model answers from the reading.
 */
export type PhotoIntent = { kind: 'draft'; action: DraftAction } | { kind: 'ask' } | { kind: 'chat' };

const PO_WORDS = /\b(po|p\.o\.?|purchase\s*orders?|order\s+(?:these|this|them|it|all)|place\s+(?:an?\s+)?order|reorder)\b|ஆர்டர்|ऑर्डर/i;
const PRODUCT_WORDS = /\b(products?|items?|add\s+(?:these|them|all|to\s+(?:my\s+)?(?:stock|catalogue|catalog))|new\s+items?|catalogue|catalog|create\s+(?:these|them))\b|பொருட்கள்|प्रोडक्ट|सामान/i;
const QUESTION = /\?|\b(what|which|how\s+many|how\s+much|read|tell|check|total|explain|translate|who|when|why)\b/i;

/** Papers whose lines can become a draft today (see CHAT_CAN in reading-render.ts). */
const LIST_KINDS: ReadonlySet<ReadingKind> = new Set(['PURCHASE_ORDER', 'PRODUCT_LIST', 'PRICE_LIST']);

export function photoIntent(matched: MatchedReading, caption: string): PhotoIntent {
  if (!matched.lines.length) return { kind: 'chat' };
  const said = caption.trim();
  const po = PO_WORDS.test(said);
  const products = PRODUCT_WORDS.test(said);
  // Both ("add the new items and make a PO"): the PO also adds what is missing, which the draft offers as one step.
  if (po) return { kind: 'draft', action: 'purchase_order' };
  if (products) return { kind: 'draft', action: 'add_products' };
  // A question about the paper is for the chat model, whatever the paper is.
  if (said && QUESTION.test(said)) return { kind: 'chat' };
  if (!LIST_KINDS.has(matched.kind)) return { kind: 'chat' };
  if (matched.kind === 'PURCHASE_ORDER') return { kind: 'draft', action: 'purchase_order' };
  if (matched.kind === 'PRODUCT_LIST') return { kind: 'draft', action: 'add_products' };
  return { kind: 'ask' };
}

/** The button ids of the "products or PO?" question, carrying the reading so a stale tap cannot pick another list. */
export const choiceId = (number: number, action: DraftAction): string => `reading ${number} ${action === 'purchase_order' ? 'po' : 'products'}`;

const CHOICE_RE = /^\s*reading\s+#?(\d+)\s+(po|products)\s*$/i;

/** A tap on one of the two choice buttons. */
export function parseChoice(text: string): { number: number; action: DraftAction } | null {
  const m = CHOICE_RE.exec(text);
  if (!m) return null;
  return { number: Number(m[1]), action: m[2]!.toLowerCase() === 'po' ? 'purchase_order' : 'add_products' };
}
