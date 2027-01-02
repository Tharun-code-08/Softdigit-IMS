import type { DraftAction } from './reading-draft';
import type { MatchedReading, ReadingKind } from './reading.types';

/** The papers a photo can be made into, as the menu offers them: id code, what it makes, and the row the person sees (title 24 characters at most). */
export const PHOTO_CHOICES = [
  { code: 'po', action: 'purchase_order', title: 'Purchase order (PO)', description: 'Buy these items from a supplier' },
  { code: 'so', action: 'sales_order', title: 'Sales order (SO)', description: 'A customer wants these items' },
  { code: 'gr', action: 'supplier_bill', title: 'Goods received (GR)', description: 'Receive these goods and record the bill' },
  { code: 'gi', action: 'goods_issue', title: 'Goods issue (GI)', description: 'Stock leaves the warehouse and goes down' },
  { code: 'cret', action: 'customer_return', title: 'Customer return', description: 'A customer sent these goods back' },
  { code: 'sret', action: 'supplier_return', title: 'Supplier return', description: 'Send these goods back to a supplier' },
  { code: 'products', action: 'add_products', title: 'Add as new products', description: 'Add these items to your products' },
  { code: 'gir', action: 'gi_return', title: 'Unused stock return', description: 'Extra stock coming back to the warehouse' },
  { code: 'count', action: 'stocktake', title: 'Stock count', description: 'This is what is on the shelf now' },
] as const satisfies ReadonlyArray<{ code: string; action: DraftAction; title: string; description: string }>;


/**
 * What to do with a photo that was just read, decided in code so the usual cases cost nothing more than the reading
 * and never depend on how a chat model words things:
 *  - `draft`: the paper says what it is (a purchase order, a product list), or the person said ("make a PO");
 *  - `ask`: it is a list that could be either, so the person is asked with two buttons;
 *  - `chat`: anything else (a question about the paper, a bill, a stock sheet): the chat model answers from the reading.
 */
export type PhotoIntent = { kind: 'draft'; action: DraftAction } | { kind: 'ask' } | { kind: 'chat' };

/** Papers that carry lines but whose kind, or whose side (customer or supplier), the paper does not settle: the person is asked. */
const ASK_KINDS: ReadonlySet<ReadingKind> = new Set(['OTHER', 'RETURN_NOTE', 'DELIVERY_NOTE', 'PRICE_LIST']);

/** What to put first in the menu for a paper that could not be settled. */
export function suggestedActions(kind: ReadingKind): DraftAction[] {
  switch (kind) {
    case 'RETURN_NOTE': return ['gi_return', 'customer_return', 'supplier_return'];
    case 'DELIVERY_NOTE': return ['supplier_bill', 'goods_issue'];
    case 'PRICE_LIST': return ['add_products', 'purchase_order'];
    default: return [];
  }
}

const PO_WORDS = /\b(po|p\.o\.?|purchase\s*orders?|order\s+(?:these|this|them|it|all)|place\s+(?:an?\s+)?order|reorder)\b|ஆர்டர்|ऑर्डर/i;
const PRODUCT_WORDS = /\b(products?|items?|add\s+(?:these|them|all|to\s+(?:my\s+)?(?:stock|catalogue|catalog))|new\s+items?|catalogue|catalog|create\s+(?:these|them))\b|பொருட்கள்|प्रोडक्ट|सामान/i;
const EXPLICIT_PO = /\b(po|p\.o\.?|purchase\s*orders?)\b/i;
const QUOTE_WORDS = /\b(quotation|quote|estimate)\b|கோட்டேஷன்|कोटेशन/i;
const SALE_WORDS = /\b(sales?\s*order|s\.?o\.?\s+for|sell\s+(?:these|this|them))\b/i;
const PRODUCT_ADD = /\b(add\s+(?:these|them|all)|new\s+(?:products?|items?)|add\s+(?:new\s+)?products?)\b/i;
/** Unused or extra stock going back to the warehouse (not a customer's or a supplier's return). */
const UNUSED_RETURN_WORDS = /\b(?:unused|extra|leftover|left\s*over|surplus)\b[^.]*\breturn|\breturn\w*\b[^.]*\b(?:unused|extra|leftover|surplus)\b|\bgi\s+return\b|\breturn\s+(?:it\s+|them\s+|this\s+)?to\s+(?:the\s+)?(?:warehouse|store)\b/i;
const GI_WORDS = /\b(gi|g\.i\.?|goods\s+issues?|issue\s+(?:these|this|them|it|stock)|stock\s+out)\b/i;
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
  // A slip says that money was paid, whatever is written beside it ("for PO 12"): never an order or a list of goods.
  if (matched.kind === 'PAYMENT_NOTE') return { kind: 'chat' };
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
  if (UNUSED_RETURN_WORDS.test(said) && !QUESTION.test(said)) return { kind: 'draft', action: 'gi_return' };
  // A return, whatever the reading took the paper for: never a PO or new products. Whose it is comes from the paper;
  // when it does not say, the assistant asks.
  if (RETURN_WORDS.test(said) && !QUESTION.test(said)) {
    if (matched.party?.role === 'customer') return { kind: 'draft', action: 'customer_return' };
    if (matched.party?.role === 'supplier') return { kind: 'draft', action: 'supplier_return' };
    return { kind: 'chat' };
  }
  if (GI_WORDS.test(said) && !QUESTION.test(said)) return { kind: 'draft', action: 'goods_issue' };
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
  if (matched.kind === 'GOODS_ISSUE') return { kind: 'draft', action: 'goods_issue' };
  if (matched.kind === 'STOCK_RETURN') return { kind: 'draft', action: 'gi_return' };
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
  // A list of products and quantities the paper does not name: ask what it is, offering every paper it could be.
  if (ASK_KINDS.has(matched.kind) && !said) return { kind: 'ask' };
  if (!LIST_KINDS.has(matched.kind)) return { kind: 'chat' };
  if (matched.kind === 'PURCHASE_ORDER') return { kind: 'draft', action: 'purchase_order' };
  if (matched.kind === 'PRODUCT_LIST') return { kind: 'draft', action: 'add_products' };
  return { kind: 'ask' };
}

/** The id of one row of the menu, carrying the reading so a stale tap cannot apply to another photo. */
export const choiceId = (number: number, action: DraftAction): string => `reading ${number} ${PHOTO_CHOICES.find((c) => c.action === action)?.code ?? 'products'}`;

const CHOICE_RE = new RegExp(`^\\s*reading\\s+#?(\\d+)\\s+(${PHOTO_CHOICES.map((c) => c.code).join('|')})\\s*$`, 'i');

/** A tap on a row of the menu (or one of the two buttons older messages carry). */
export function parseChoice(text: string): { number: number; action: DraftAction } | null {
  const m = CHOICE_RE.exec(text);
  if (!m) return null;
  const code = m[2]!.toLowerCase();
  return { number: Number(m[1]), action: PHOTO_CHOICES.find((c) => c.code === code)!.action };
}
