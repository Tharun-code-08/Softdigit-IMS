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
const EXPLICIT_PO = /\b(po|p\.o\.?|purchase\s*orders?)\b/i;
const QUOTE_WORDS = /\b(quotation|quote|estimate)\b|கோட்டேஷன்|कोटेशन/i;
const SALE_WORDS = /\b(sales?\s*order|s\.?o\.?\s+for|sell\s+(?:these|this|them))\b/i;
const PRODUCT_ADD = /\b(add\s+(?:these|them|all)|new\s+(?:products?|items?)|add\s+(?:new\s+)?products?)\b/i;
const COUNT_WORDS = /\b(stock\s*-?\s*(?:count|take|check)|stocktake|physical\s+(?:count|stock))\b/i;
const OPENING_WORDS = /\bopening\s+(?:stock|balance|quantit(?:y|ies))\b/i;
const PRICE_CHANGE_WORDS = /\b(?:price\s+(?:change|update|revision)|(?:update|change|revise)\s+(?:the\s+|these\s+|my\s+)?(?:selling\s+)?prices?|new\s+(?:selling\s+)?prices?)\b/i;
// Words that name a return paper (not "return" alone, which is said of other things).
const RETURN_WORDS = /\b(?:goods|sales|purchase|customer|supplier|stock)\s+returns?\b|\breturn\s+(?:note|slip)\b/i;
const QUESTION = /\?|\b(what|which|how\s+many|how\s+much|read|tell|check|total|explain|translate|who|when|why)\b/i;

/** Papers whose lines can become a draft today (see CHAT_CAN in reading-render.ts). */
const LIST_KINDS: ReadonlySet<ReadingKind> = new Set(['PURCHASE_ORDER', 'PRODUCT_LIST', 'PRICE_LIST']);

export function photoIntent(matched: MatchedReading, caption: string): PhotoIntent {
  if (!matched.lines.length) return { kind: 'chat' };
  const said = caption.trim();
  // A customer's order or quotation request is read as theirs: "order this" on it does not mean buying it. Only the
  // words "purchase order" / "PO" (or asking to add products) turn it into something else.
  if (matched.kind === 'SALES_ORDER' || matched.kind === 'QUOTATION_REQUEST') {
    if (EXPLICIT_PO.test(said)) return { kind: 'draft', action: 'purchase_order' };
    if (QUOTE_WORDS.test(said)) return { kind: 'draft', action: 'quotation' };
    if (SALE_WORDS.test(said)) return { kind: 'draft', action: 'sales_order' };
    if (PRODUCT_ADD.test(said)) return { kind: 'draft', action: 'add_products' };
    if (said && QUESTION.test(said)) return { kind: 'chat' };
    return { kind: 'draft', action: matched.kind === 'SALES_ORDER' ? 'sales_order' : 'quotation' };
  }
  // A return, whatever the reading took the paper for: never a PO or new products. Whose it is comes from the paper;
  // when it does not say, the assistant asks.
  if (RETURN_WORDS.test(said) && !QUESTION.test(said)) {
    if (matched.party?.role === 'customer') return { kind: 'draft', action: 'customer_return' };
    if (matched.party?.role === 'supplier') return { kind: 'draft', action: 'supplier_return' };
    return { kind: 'chat' };
  }
  if (OPENING_WORDS.test(said)) return { kind: 'draft', action: 'opening_stock' };
  if (PRICE_CHANGE_WORDS.test(said)) return { kind: 'draft', action: 'price_change' };
  if (COUNT_WORDS.test(said)) return { kind: 'draft', action: 'stocktake' };
  if (QUOTE_WORDS.test(said)) return { kind: 'draft', action: 'quotation' };
  if (SALE_WORDS.test(said)) return { kind: 'draft', action: 'sales_order' };
  const po = PO_WORDS.test(said);
  const products = PRODUCT_WORDS.test(said);
  // Both ("add the new items and make a PO"): the PO also adds what is missing, which the draft offers as one step.
  if (po) return { kind: 'draft', action: 'purchase_order' };
  if (products) return { kind: 'draft', action: 'add_products' };
  // A question about the paper is for the chat model, whatever the paper is.
  if (said && QUESTION.test(said)) return { kind: 'chat' };
  if (matched.kind === 'STOCK_COUNT') return { kind: 'draft', action: 'stocktake' };
  if (matched.kind === 'OPENING_STOCK') return { kind: 'draft', action: 'opening_stock' };
  // A price list of products that are all already in the shop is new prices for them.
  if (matched.kind === 'PRICE_LIST' && matched.lines.every((l) => l.crossedOut || l.match.productId)) return { kind: 'draft', action: 'price_change' };
  if (matched.kind === 'SUPPLIER_BILL') return { kind: 'draft', action: 'supplier_bill' };
  // Whose it is decides what a return or delivery note means; when the paper does not say, the assistant asks.
  if (matched.kind === 'RETURN_NOTE' && matched.party?.role === 'customer') return { kind: 'draft', action: 'customer_return' };
  if (matched.kind === 'RETURN_NOTE' && matched.party?.role === 'supplier') return { kind: 'draft', action: 'supplier_return' };
  // A supplier's delivery note means goods arrived, which is not this.
  if (matched.kind === 'DELIVERY_NOTE' && matched.party?.role === 'customer') return { kind: 'draft', action: 'delivery_note' };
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
