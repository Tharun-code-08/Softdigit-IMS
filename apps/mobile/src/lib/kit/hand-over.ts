import { describeError } from '@/lib/errors';
import type { WhatsAppKind } from '@/lib/whatsapp-send';

/**
 * Giving a document to somebody: as a PDF to share or to print, or on WhatsApp. One line for each kind the server has a paper
 * of; the others (a transfer, a delivery note, a request, a return of a customer, a damage report, a stock count) have none, on the
 * website either. Pure, tested against the server in hand-over.test.ts; components/kit/HandOver shows it.
 */
type Row = {
  path: (id: string) => string;
  /** The right that the server asks for. */
  right: string;
  file: (number: string) => string;
  /** The kinds that the server sends on WhatsApp. The PDF of any other is shared. */
  whatsapp?: WhatsAppKind;
  /** The states in which it is not given to anybody. */
  notWhen?: readonly string[];
  /** The states in which it is still shared and printed, and no longer sent. */
  notSentWhen?: readonly string[];
};

const document = (kind: string) => (id: string) => `/documents/${kind}/${id}/pdf`;
const byNumber = (number: string) => `${number}.pdf`;

const ROWS = {
  'credit-note': { path: (id) => `/credit-notes/${id}/pdf`, right: 'shop:read', file: byNumber },
  'eway-bill': { path: (id) => `/eway-bills/${id}/pdf`, right: 'shop:read', file: (number) => `eway-bill-${number}.pdf`, notWhen: ['DRAFT'] },
  'goods-issue': { path: document('goods-issue'), right: 'goods_issue:read', file: byNumber },
  'goods-receipt': { path: document('goods-receipt'), right: 'goods_receipt:read', file: byNumber },
  invoice: { path: document('invoice'), right: 'shop:read', file: byNumber, whatsapp: 'invoice', notWhen: ['DRAFT', 'VOID'] },
  payment: { path: document('payment'), right: 'shop:read', file: byNumber, whatsapp: 'payment', notSentWhen: ['REVERSED'] },
  /** The receipt of the till, 80 mm wide. */
  'pos-bill': { path: document('pos-bill'), right: 'shop:read', file: (number) => `receipt-${number}.pdf`, whatsapp: 'pos-bill', notWhen: ['DRAFT', 'VOID'] },
  'purchase-order': { path: document('purchase-order'), right: 'purchase_order:read', file: byNumber },
  'sales-order': { path: document('sales-order'), right: 'shop:read', file: byNumber, whatsapp: 'sales-order', notSentWhen: ['CANCELLED'] },
  // A draft goes to the customer for the first time with its main action.
  'sales-quotation': { path: document('sales-quotation'), right: 'shop:read', file: byNumber, whatsapp: 'sales-quotation', notSentWhen: ['DRAFT', 'CANCELLED', 'CONVERTED'] },
  'supplier-bill': { path: document('supplier-bill'), right: 'shop:read', file: byNumber },
  'supplier-payment': { path: document('supplier-payment'), right: 'shop:read', file: byNumber },
  'supplier-return': { path: document('goods-return'), right: 'shop:read', file: byNumber },
} satisfies Record<string, Row>;

export type HandOverKind = keyof typeof ROWS;
export const HAND_OVER: Readonly<Record<HandOverKind, Row>> = ROWS;

/** A PDF of the server. `version`: it is made anew once the record is another one. `shopId`: for a document that the server finds only in its own shop. */
export type Paper = { url: string; filename: string; version: string; shopId?: string };
export type GivenDocument = {
  id: string;
  number: string;
  status: string;
  /** Its `updatedAt`. */
  version: string;
};

/** The paper of a document, or null when it is not given to anybody, or not by this person. */
export function paperOf(kind: HandOverKind, { id, number, status, version }: GivenDocument, can: (permission: string) => boolean): Paper | null {
  const { path, right, file, notWhen } = HAND_OVER[kind];
  if (!can(right) || notWhen?.includes(status) || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return null;
  return { url: path(id), filename: file(number), version };
}

/** The name the server sends it on WhatsApp by, where it does that in this state. */
export function whatsAppOf(kind: HandOverKind, status: string): WhatsAppKind | null {
  const { whatsapp, notWhen = [], notSentWhen = [] } = HAND_OVER[kind];
  return whatsapp && !notWhen.includes(status) && !notSentWhen.includes(status) ? whatsapp : null;
}

/** A PDF that did not come, with the status of the answer and whether the server said why in its own words. */
export class PaperError extends Error {
  constructor(message: string, readonly status: number | undefined, readonly isSaid: boolean) {
    super(message);
    this.name = 'PaperError';
  }
}

export const NOT_HERE_YET = 'This document cannot be printed here yet.';
/** An older server knows no paper for this kind and answers with its bare "not found". */
export function paperProblem(error: unknown): string {
  if (error instanceof PaperError && error.status === 404 && !error.isSaid) return NOT_HERE_YET;
  return describeError(error, 'Could not get the document.').message;
}
