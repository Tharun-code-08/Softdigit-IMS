import type { DocumentPdfKind } from '@/common/pdf/document-pdf.types';
import { TYPED_MAX } from './typed-limit';

/** The documents that can be sent as a PDF from WhatsApp. */
export type FindableKind = Extract<DocumentPdfKind, 'purchase-order' | 'goods-receipt' | 'supplier-bill' | 'sales-order' | 'invoice' | 'payment'>;

export const FINDABLE_KINDS: readonly FindableKind[] = ['purchase-order', 'goods-receipt', 'supplier-bill', 'sales-order', 'invoice', 'payment'];

export const isFindableKind = (value: string): value is FindableKind => (FINDABLE_KINDS as readonly string[]).includes(value);

/** How a document is named to a person. */
export const KIND_LABEL: Record<FindableKind, string> = {
  'purchase-order': 'Purchase order',
  'goods-receipt': 'Goods receipt',
  'supplier-bill': 'Supplier bill',
  'sales-order': 'Sales order',
  invoice: 'Invoice',
  payment: 'Payment receipt',
};

/** What the person asked for: one kind, and how to narrow it. */
export type DocumentRequest = {
  kind: FindableKind;
  /** "invoice 42", "PO-00017": matched ignoring zeros and case. */
  number?: string;
  /** "invoice for Kumar": part of the customer's or supplier's name. */
  party?: string;
  /** "last invoice": the newest one. Without it (and without a number) the answer is a list to pick from. */
  latest: boolean;
  /** "outstanding invoices": issued and not fully paid. */
  outstanding: boolean;
};

// Longest alternatives first. A bare "bill" is not a kind: it means an invoice to some shops and a supplier's bill to others.
const KIND_WORDS: Array<[FindableKind, string]> = [
  ['goods-receipt', String.raw`goods\s*receipts?|receiving\s+notes?|grns?|gr`],
  ['payment', String.raw`payment\s+receipts?|receipts?`],
  ['supplier-bill', String.raw`supplier\s+bills?|purchase\s+bills?|vendor\s+bills?`],
  ['purchase-order', String.raw`purchase\s*orders?|pos?`],
  ['sales-order', String.raw`sales\s*orders?|so`],
  ['invoice', String.raw`(?:sales\s+|tax\s+)?invoices?(?:\s+bills?)?|sales\s+bills?|inv`],
];

const VERB = /^(?:(?:please|pls|kindly)\s+)?(?:(?:can|could|will)\s+you\s+)?(?:send|share|get|give|download|forward|resend|fetch)\s+(?:me\s+)?(?:(?:a|an|the|my|our)\s+)?(?:copy\s+of\s+(?:the\s+)?)?/i;
/** The asking word at the end, as in Hindi and Tamil: "last invoice bhejo", "invoice copy venum", "last PO send me". */
const VERB_LAST = /\s+(?:send(?:\s+me|\s+it)?|share|bhejo|bhej\s*do|do|chahiye|dikhao|anuppu(?:nga)?|kudu(?:nga)?|venum|vendum)(?:\s+(?:please|pls|sir|bhai))*\s*[.!?]*$/i;
const TRAILING = /\s+(?:pdf|copy|file|please|pls|now|thanks|thank\s+you)\s*[.!?]*$/i;
const NUMBER = String.raw`[A-Za-z]{0,8}[-/]?\d[\w/-]*`;
const LATEST = String.raw`(?:last|latest|recent|previous|newest)`;
const OUTSTANDING = String.raw`(?:outstanding|unpaid|pending|overdue|due)`;

const SHAPES: Array<{ kind: FindableKind; pattern: RegExp }> = KIND_WORDS.map(([kind, words]) => ({
  kind,
  pattern: new RegExp(
    `^(?:(${LATEST})\\s+)?(?:(${OUTSTANDING})\\s+)?(${words})\\s*(?:(?:no\\.?|number|#|:)\\s*)?(${NUMBER})?(?:\\s+(?:for|of|from|by)\\s+(.{2,60}?))?$`,
    'i',
  ),
}));

/**
 * What someone typed to get a document: "send invoice 42", "get the last PO", "share unpaid invoices", "send me the
 * sales order for Kumar Stores". Understood in code, with no AI call, and only when a sending word (or "pdf") is
 * there, so a question like "how many invoices are overdue?" still goes to the assistant. Returns null for anything
 * that is not clearly one request.
 */
export function parseDocumentRequest(text: string): DocumentRequest | null {
  if (text.length > TYPED_MAX) return null;
  let rest = text.trim().replace(/\s+/g, ' ');
  if (!rest || rest.length > 120) return null;
  const hadPdfWord = /\bpdf\b/i.test(rest);
  const verb = VERB.exec(rest);
  const asked = verb ? null : VERB_LAST.exec(rest);
  if (!verb && !asked && !hadPdfWord) return null;
  if (verb) rest = rest.slice(verb[0].length);
  if (asked) rest = `latest ${rest.slice(0, asked.index)}`.replace(/^latest (?=(?:the\s+)?(?:last|latest|recent|previous|newest)\b|.*\d)/i, '');
  rest = rest.replace(TRAILING, '').replace(/^(?:pdf|file)\s+of\s+(?:the\s+)?/i, '').trim();
  if (!rest) return null;

  for (const { kind, pattern } of SHAPES) {
    const m = pattern.exec(rest);
    if (!m) continue;
    const [, latest, outstanding, word, typedNumber, party] = m;
    // "PO-00017": the kind word took "PO", so the number starts with its separator; the prefix is part of the number.
    const number = typedNumber && /^[-/]/.test(typedNumber) ? `${word}${typedNumber}` : typedNumber;
    // "unpaid" only means something for what customers owe.
    if (outstanding && kind !== 'invoice') return null;
    // A bare "so" or "gr" followed by words is more likely a sentence than a document.
    const request: DocumentRequest = { kind, latest: Boolean(latest), outstanding: Boolean(outstanding) };
    if (number) request.number = number;
    if (party?.trim()) request.party = party.trim();
    return request;
  }
  return null;
}

const digitsOf = (s: string) => s.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
/** The figure a number ends with: what counts up, in a series that also carries the year ("INV-2026-00042"). */
const lastFigureOf = (s: string) => (s.match(/\d+/g)?.at(-1) ?? '').replace(/^0+(?=\d)/, '');
const lettersOf = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * How well a document's number matches what was typed: 0 the same, 1 the same figure with other zeros, a missing prefix
 * or a missing year ("42" for "INV-00042" and "INV-2026-00042"), 2 contains it, 3 not at all. Lower is better.
 */
export function numberRank(candidate: string, typed: string): 0 | 1 | 2 | 3 {
  if (normalized(candidate) === normalized(typed)) return 0;
  const wanted = digitsOf(typed);
  if (wanted && (digitsOf(candidate) === wanted || lastFigureOf(candidate) === wanted)) {
    const prefix = lettersOf(typed);
    if (!prefix || lettersOf(candidate).startsWith(prefix) || prefix.startsWith(lettersOf(candidate))) return 1;
  }
  return normalized(candidate).includes(normalized(typed)) ? 2 : 3;
}

/**
 * Endings a document number may have for what was typed: the text itself, and the figure padded with zeros
 * ("42" -> "42", "042", "0042", ... "00000042"), since numbers like INV-00042 are zero-padded. Used to narrow the
 * search in the database; `numberRank` then picks the right one.
 */
export function numberEndings(typed: string): string[] {
  const out = new Set<string>([typed.trim()]);
  const digits = digitsOf(typed);
  if (digits) for (let width = digits.length; width <= 8; width += 1) out.add(digits.padStart(width, '0'));
  return [...out].filter(Boolean);
}
