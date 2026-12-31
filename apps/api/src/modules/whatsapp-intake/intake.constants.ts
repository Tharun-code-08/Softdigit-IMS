import { WhatsAppIntakeDocType } from '@prisma/client';

/** BullMQ queue for the engine: inbound messages, reading (extraction) and applying. */
export const WHATSAPP_INTAKE_QUEUE = 'whatsapp-intake';

/** "platform" for the SoftDigit number; a workspace's own number is keyed by its phone_number_id. */
export const PLATFORM_CHANNEL = 'platform';

export type IntakeInboundJob = {
  kind: 'inbound';
  companyId: string;
  channelKey: string;
  waMessageId: string;
  from: string;
  /** image | document | list | button | text */
  type: 'image' | 'document' | 'choice' | 'text';
  mediaId?: string;
  mimeType?: string;
  filename?: string;
  caption?: string;
  /** The id of a tapped list row or button. */
  choiceId?: string;
  text?: string;
};
export type IntakeExtractJob = { kind: 'extract'; companyId: string; documentId: string };
export type IntakeApplyJob = { kind: 'apply'; companyId: string; documentId: string; actorUserId: string; via: 'WHATSAPP' | 'WEB' | 'AUTO' };
export type IntakeJob = IntakeInboundJob | IntakeExtractJob | IntakeApplyJob;

/** The kinds this release reads and applies. The others are listed but answered with "not yet". */
export const SUPPORTED_TYPES: readonly WhatsAppIntakeDocType[] = [
  WhatsAppIntakeDocType.PURCHASE_BILL,
  WhatsAppIntakeDocType.PAYMENT_RECEIPT,
  WhatsAppIntakeDocType.VISITING_CARD,
];

/** What a customer's number may send: only receipts for their own bills. */
export const CUSTOMER_TYPES: readonly WhatsAppIntakeDocType[] = [WhatsAppIntakeDocType.PAYMENT_RECEIPT];

/** The "What is this?" list, in the order shown. Titles are at most 24 characters (Meta's limit). */
export const DOC_TYPE_OPTIONS: ReadonlyArray<{ type: WhatsAppIntakeDocType; title: string; description: string }> = [
  { type: WhatsAppIntakeDocType.PURCHASE_BILL, title: 'Purchase bill', description: 'Stock in from a supplier' },
  { type: WhatsAppIntakeDocType.SALES_BILL, title: 'Sales bill / order', description: 'Stock out to a customer' },
  { type: WhatsAppIntakeDocType.PAYMENT_RECEIPT, title: 'Payment receipt', description: 'A payment against a bill' },
  { type: WhatsAppIntakeDocType.RETURN, title: 'Return', description: 'Goods coming back' },
  { type: WhatsAppIntakeDocType.VISITING_CARD, title: 'New customer / card', description: 'A visiting card' },
  { type: WhatsAppIntakeDocType.STOCK_COUNT, title: 'Stock count sheet', description: 'A counted stock list' },
];

/**
 * Two more rows in the same list for staff: a handwritten or printed list the assistant reads line by line (matching
 * your products, in English, Tamil or Hindi) and turns into a purchase order or new products.
 */
export type ReadAction = 'po' | 'products' | 'count' | 'return' | 'sale';
export const READ_OPTIONS: ReadonlyArray<{ action: 'po' | 'products'; title: string; description: string; label: string; caption: string }> = [
  { action: 'po', title: 'Order list → make PO', description: 'A handwritten or printed order', label: 'order list', caption: 'make a purchase order' },
  { action: 'products', title: 'Product / price list', description: 'Add the items as products', label: 'product list', caption: 'add these as new products' },
];

/** Types the document engine cannot read, which the assistant can: their own menu row sends a staff photo to it. */
export const TYPE_READS: Partial<Record<WhatsAppIntakeDocType, 'count' | 'return' | 'sale'>> = {
  SALES_BILL: 'sale',
  STOCK_COUNT: 'count',
  RETURN: 'return',
};

/** What a staff photo is called in replies, and the words the assistant's reading gets with it. */
export const READ_WORDS: Record<ReadAction, { label: string; caption: string }> = {
  po: { label: 'order list', caption: 'make a purchase order' },
  products: { label: 'product list', caption: 'add these as new products' },
  count: { label: 'stock count sheet', caption: 'record this as a stock count' },
  sale: { label: 'sales bill or order', caption: 'make a sales order for this customer' },
  return: { label: 'return note', caption: 'this is a goods return note' },
};

export function isReadAction(value: unknown): value is ReadAction {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(READ_WORDS, value);
}

export const DOC_TYPE_LABEL: Record<WhatsAppIntakeDocType, string> = {
  PURCHASE_BILL: 'Purchase bill',
  SALES_BILL: 'Sales bill',
  PAYMENT_RECEIPT: 'Payment receipt',
  RETURN: 'Return',
  VISITING_CARD: 'Visiting card',
  STOCK_COUNT: 'Stock count sheet',
};

/** Interactive ids: wi:type:<TYPE>, wi:ok:<docId>, wi:edit:<docId>, wi:no:<docId>, and an answer to a question (intake-questions.ts). */
export const CHOICE_PREFIX = 'wi:';

export function typeChoiceId(type: WhatsAppIntakeDocType): string {
  return `${CHOICE_PREFIX}type:${type}`;
}

export function readChoiceId(action: ReadAction): string {
  return `${CHOICE_PREFIX}read:${action}`;
}

export type ParsedChoice =
  | { action: 'type'; type: WhatsAppIntakeDocType }
  | { action: 'read'; read: ReadAction }
  | { action: 'ok' | 'edit' | 'no'; documentId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads a tapped id; anything that is not ours (or malformed) is null. */
export function parseChoice(id: string | undefined | null): ParsedChoice | null {
  if (!id?.startsWith(CHOICE_PREFIX)) return null;
  const [, action, value] = id.split(':');
  if (action === 'type') {
    const type = value as WhatsAppIntakeDocType;
    return (Object.values(WhatsAppIntakeDocType) as string[]).includes(type) ? { action: 'type', type } : null;
  }
  if (action === 'read') return isReadAction(value) ? { action: 'read', read: value } : null;
  if ((action === 'ok' || action === 'edit' || action === 'no') && UUID.test(value ?? '')) return { action, documentId: value };
  return null;
}

/** Words that start the "choose first, then send the photo" flow. */
export const START_WORDS = /^\s*(doc|docs|document|documents|bill|bills|upload|scan)\s*$/i;
export const CANCEL_WORDS = /^\s*(cancel|stop|no)\s*$/i;

/** How long a photo waits for its type before words typed after it no longer count as about it. */
export const PHOTO_WORDS_WINDOW_MS = 5 * 60_000;

/**
 * What the words sent with or just after a photo say it is ("products need to add", "make PO", "this is a bill"), so
 * the person is not asked again. Null when the words say nothing about it.
 */
export function photoIntent(text: string | null | undefined): { read: ReadAction } | { type: WhatsAppIntakeDocType } | null {
  const t = (text ?? '').slice(0, 200);
  if (!t.trim() || t.length > 120) return null;
  // A question ("show overdue invoices", "what items are low?") is for the assistant, not about the photo.
  if (/\?/.test(t) || /^\s*(show|list|how|what|which|who|when|where|give|tell|check|find|get|send)\b/i.test(t)) return null;
  if (/\b(receipts?|payments?|paid)\b/i.test(t)) return { type: 'PAYMENT_RECEIPT' };
  if (/\b(stock\s*-?\s*(count|take)|stocktake|physical\s+(count|stock))\b/i.test(t)) return { read: 'count' };
  if (/\b(goods|sales|purchase|customer|supplier|stock)\s+returns?\b|\breturn\s+(note|slip)\b/i.test(t)) return { read: 'return' };
  if (/\bsales?\s+(?:orders?|bills?)\b/i.test(t)) return { read: 'sale' };
  if (/\b(po|purchase\s+orders?|order\s+list|indent|order\s+these|to\s+order)\b/i.test(t)) return { read: 'po' };
  if (/\b(products?|items?|price\s*list|rate\s*list|catalog(ue)?|new\s+stock\s+list)\b/i.test(t)) return { read: 'products' };
  if (/\b(bills?|invoices?)\b/i.test(t)) return { type: 'PURCHASE_BILL' };
  return null;
}

/** Photos up to 5 MB, PDFs up to 10 MB (as the assistant). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MEDIA_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/** Messages a number may send in RATE_WINDOW_MS before the engine stops reading them. */
export const RATE_LIMIT = 30;
export const RATE_WINDOW_MS = 10 * 60_000;

/** Meta's customer service window: free-form replies only within 24 hours of the person's last message — an hour is
 * kept back, like the chat assistant's own rule, so a reply queued at the edge cannot be refused for being late. */
export const SERVICE_WINDOW_MS = 23 * 60 * 60_000;

/** Matching thresholds live with the matching code, shared with the chat assistant's photo reading. */
export { AUTO_MATCH, SUGGEST_MATCH } from '../../common/matching/name-matching';
