/**
 * What the assistant reads off a photo of a note, bill or list. The model fills `Reading` (see reading.schema.ts);
 * code then matches it to the workspace's records (`MatchedReading`) and checks the numbers. Nothing here is a draft:
 * a reading only says what the paper says, a draft is made from it afterwards and approved by a person.
 */

/** What the paper is. OTHER is anything that is not a business note (the reading says so and stops). */
export const READING_KINDS = [
  'PURCHASE_ORDER',
  'SUPPLIER_BILL',
  'SALES_ORDER',
  'QUOTATION_REQUEST',
  'PRODUCT_LIST',
  'PRICE_LIST',
  'STOCK_COUNT',
  'OPENING_STOCK',
  'RETURN_NOTE',
  'DELIVERY_NOTE',
  'GOODS_ISSUE',
  'STOCK_RETURN',
  'PAYMENT_NOTE',
  'EXPENSE_SLIP',
  'CONTACT_LIST',
  'OTHER',
] as const;
export type ReadingKind = (typeof READING_KINDS)[number];

export const READING_LANGUAGES = ['en', 'ta', 'hi', 'mixed', 'other'] as const;
export type ReadingLanguage = (typeof READING_LANGUAGES)[number];

export const READING_LEGIBILITY = ['clear', 'partly', 'poor'] as const;
export type ReadingLegibility = (typeof READING_LEGIBILITY)[number];

/** The parts of a line the model was not sure it read right. */
export const UNCLEAR_FIELDS = ['name', 'quantity', 'unit', 'rate', 'amount'] as const;
export type UnclearField = (typeof UNCLEAR_FIELDS)[number];

export type ReadingLine = {
  /** The item exactly as written, in its own script ("அரிசி 25kg"). */
  written: string;
  /** The item's name in English (the same as `written` when it is English). Brand names stay as they are. */
  english: string;
  /** A product code, SKU or barcode when the paper has one. */
  code: string | null;
  quantity: number | null;
  /** As written: kg, pcs, box, dz, ltr. */
  unit: string | null;
  /** Price for one unit, when the paper has one. */
  rate: number | null;
  /** The line's total as written. */
  amount: number | null;
  mrp: number | null;
  /** Struck out on the paper: not part of the order. */
  crossedOut: boolean;
  /** Anything else written against the line (a tick, "free", "urgent"). */
  note: string | null;
  /** What the model could not read with confidence. Empty when it is sure of the whole line. */
  unclear: UnclearField[];
};

export type ReadingPartyRole = 'supplier' | 'customer' | 'unknown';

export type Reading = {
  kind: ReadingKind;
  language: ReadingLanguage;
  legibility: ReadingLegibility;
  party: { name: string | null; phone: string | null; gstin: string | null; role: ReadingPartyRole } | null;
  /** YYYY-MM-DD */
  date: string | null;
  /** The bill, order or reference number written on it. */
  reference: string | null;
  /** The grand total as written. */
  total: number | null;
  lines: ReadingLine[];
  /** Every piece of text on the paper, line by line, in its own script: the source for questions asked later. */
  transcript: string;
  /** Anything written that is not a line (delivery instructions, a margin remark). */
  notes: string | null;
};

/** The most lines one note may have. A longer one is cut here and the person is told. */
export const MAX_READING_LINES = 200;

/** A problem found in a line by code (the model's own doubts are `unclear`). */
export type LineIssue =
  | { code: 'unclear'; fields: UnclearField[] }
  | { code: 'amount_mismatch'; expected: number; written: number }
  | { code: 'no_quantity' }
  | { code: 'no_product_match' };

export type ProductChoice = { id: string; label: string; score: number };

export type MatchedLine = ReadingLine & {
  /** 1-based, in the paper's order (crossed-out lines keep their number). */
  index: number;
  match: {
    productId: string | null;
    label: string | null;
    code: string | null;
    uom: string | null;
    score: number;
    method: 'code' | 'barcode' | 'alias' | 'name' | 'ai' | 'none' | 'manual';
    suggestions: ProductChoice[];
  };
  issues: LineIssue[];
};

export type MatchedParty = { id: string | null; label: string | null; score: number; suggestions: Array<{ id: string; label: string; score: number }> };

export type MatchedReading = Omit<Reading, 'lines'> & {
  lines: MatchedLine[];
  /** More lines were on the paper than are kept. */
  truncated: boolean;
  supplier: MatchedParty | null;
  customer: MatchedParty | null;
};
