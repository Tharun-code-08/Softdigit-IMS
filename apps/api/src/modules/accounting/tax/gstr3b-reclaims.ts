import { Prisma } from '@prisma/client';
import { monthName } from './gstr2b';
import { noTax, type Tax, taxTotal } from './gstr2b-itc';

/**
 * GSTR-3B table 4(D)(1) (accounting roadmap 2, slice 9.7), the part with no database.
 *
 * Since CBIC Circular 170/02/2022, credit reversed under 4(B)(2) because it may not be kept yet (here: a GSTR-2B
 * document not in the books, or the tax it shows above the bill) is taken back in a later month once it may be: it is
 * added to 4(A)(5) and shown again in 4(D)(1). The GST portal keeps these in the Electronic Credit Reversal and
 * Re-claimed Statement, and checks 4(D)(1) against its balance.
 *
 * Each GSTR-3B marked as filed here records, document by document, what it reversed that may be taken back, and what it
 * took back. A later month takes back, for each document still owed, what its 2B month would no longer reverse today
 * (its bill booked and matched, a mismatch accepted or corrected), less what was taken back already:
 * - only once the bill is booked in or before that month: credit is taken back in the month it may be;
 * - not when the bill's credit was taken from the books in its own month (a month filed from the books, or one with no
 *   GSTR-2B here before the first filing): that month took it already;
 * - credit taken back and then reversed again (a bill unlinked, a mismatch reopened) is named, not reversed again here.
 */

const ZERO = new Prisma.Decimal(0);
const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const;
const each = (f: (h: (typeof HEADS)[number]) => Prisma.Decimal): Tax => ({ igst: f('igst'), cgst: f('cgst'), sgst: f('sgst'), cess: f('cess') });
export const addTax = (a: Tax, b: Tax): Tax => each((h) => a[h].add(b[h]));
export const subTax = (a: Tax, b: Tax): Tax => each((h) => a[h].sub(b[h]));
const atLeastZero = (a: Tax): Tax => each((h) => Prisma.Decimal.max(a[h], ZERO));
const isZero = (a: Tax) => HEADS.every((h) => a[h].eq(0));

export type FilingLineKind = 'REVERSED' | 'RECLAIMED';
export type ReversalReason = 'NOT_IN_BOOKS' | 'ABOVE_BOOKS';

/** A line of a filed GSTR-3B (see Gstr3bFilingLine). Months are YYYY-MM. */
export type FiledLine = {
  kind: FilingLineKind;
  /** The month of the filed GSTR-3B the line is in. */
  filedMonth: string;
  /** The month of the GSTR-2B the document is in. */
  sourceMonth: string;
  documentKey: string;
  label: string;
  reason: string | null;
  tax: Tax;
};

/** A document of a GSTR-2B as it stands today: what it reverses under 4(B)(2), and the month its linked bill is in. */
export type CurrentDocument = { reversed: Tax; bookMonth: string | null };

/** The documents of one month's GSTR-2B today, by key; undefined when that 2B is no longer uploaded. */
export type SourceMonth = Map<string, CurrentDocument> | undefined;

export type ReclaimDocument = {
  sourceMonth: string;
  documentKey: string;
  label: string;
  reason: string | null;
  /** Reversed under 4(B)(2) in the source month's filed GSTR-3B. */
  reversed: Tax;
  /** Taken back in months filed before this one. */
  reclaimedBefore: Tax;
  /** Taken back now, in 4(D)(1). */
  reclaimed: Tax;
};

export type Reclaims = { total: Tax; documents: ReclaimDocument[]; notes: string[] };

const named = (labels: string[]) => `${labels.slice(0, 5).join(', ')}${labels.length > 5 ? '…' : ''}`;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * What `month` takes back under 4(D)(1). `lines` are those of the GSTIN's filings before `month`; `sources` the 2B
 * months they name, as they stand today; `takenFromBooks(bookMonth)` whether a bill booked in that month had its
 * credit taken from the books then.
 */
export function reclaimsFor(month: string, lines: FiledLine[], sources: Map<string, SourceMonth>, takenFromBooks: (bookMonth: string) => boolean): Reclaims {
  type Owed = { sourceMonth: string; documentKey: string; label: string; reason: string | null; reversed: Tax; reclaimedBefore: Tax };
  const owed = new Map<string, Owed>();
  const keyOf = (l: FiledLine) => `${l.sourceMonth}#${l.documentKey}`;
  for (const l of lines) {
    if (l.filedMonth >= month) continue;
    const k = keyOf(l);
    const o = owed.get(k) ?? { sourceMonth: l.sourceMonth, documentKey: l.documentKey, label: l.label, reason: null, reversed: noTax(), reclaimedBefore: noTax() };
    if (l.kind === 'REVERSED') {
      o.reversed = addTax(o.reversed, l.tax);
      o.reason = l.reason;
      o.label = l.label;
    } else {
      o.reclaimedBefore = addTax(o.reclaimedBefore, l.tax);
    }
    owed.set(k, o);
  }

  let total = noTax();
  const documents: ReclaimDocument[] = [];
  const gone2b = new Set<string>();
  const goneDocuments: string[] = [];
  const laterBills: string[] = [];
  const fromBooks: string[] = [];
  const reversedAgain: string[] = [];
  for (const o of [...owed.values()].sort((a, b) => a.sourceMonth.localeCompare(b.sourceMonth) || a.label.localeCompare(b.label))) {
    const outstanding = atLeastZero(subTax(o.reversed, o.reclaimedBefore));
    if (isZero(outstanding) && isZero(o.reclaimedBefore)) continue;
    const source = sources.get(o.sourceMonth);
    if (!source) {
      if (!isZero(outstanding)) gone2b.add(o.sourceMonth);
      continue;
    }
    const doc = source.get(o.documentKey);
    if (!doc) {
      if (!isZero(outstanding)) goneDocuments.push(o.label);
      continue;
    }
    // What the document no longer reverses, head by head, less what was taken back already.
    const cleared = atLeastZero(subTax(o.reversed, doc.reversed));
    if (taxTotal(o.reclaimedBefore).gt(taxTotal(cleared))) reversedAgain.push(o.label);
    const now = atLeastZero(subTax(cleared, o.reclaimedBefore));
    if (isZero(now)) continue;
    if (!doc.bookMonth) continue;
    if (doc.bookMonth > month) {
      laterBills.push(o.label);
      continue;
    }
    if (doc.bookMonth < month && takenFromBooks(doc.bookMonth)) {
      fromBooks.push(o.label);
      continue;
    }
    total = addTax(total, now);
    documents.push({ sourceMonth: o.sourceMonth, documentKey: o.documentKey, label: o.label, reason: o.reason, reversed: o.reversed, reclaimedBefore: o.reclaimedBefore, reclaimed: now });
  }

  const notes: string[] = [];
  if (documents.length) {
    notes.push(`4(D)(1): credit on ${documents.length} ${plural(documents.length, 'document', 'documents')} reversed in an earlier month is taken back in 4(A)(5) now that ${plural(documents.length, 'its bill is', 'their bills are')} matched or accepted`);
  }
  if (gone2b.size) {
    const months = [...gone2b].sort().map(monthName).join(', ');
    notes.push(`Credit reversed in ${months} cannot be checked for taking back: that month's GSTR-2B is no longer uploaded here. Upload it again`);
  }
  if (goneDocuments.length) {
    notes.push(`${goneDocuments.length} ${plural(goneDocuments.length, 'document', 'documents')} reversed in an earlier month ${plural(goneDocuments.length, 'is', 'are')} no longer in ${plural(goneDocuments.length, 'its', 'their')} GSTR-2B as uploaded now, so ${plural(goneDocuments.length, 'its', 'their')} credit is not taken back here: ${named(goneDocuments)}`);
  }
  if (laterBills.length) {
    notes.push(`${laterBills.length} ${plural(laterBills.length, 'document', 'documents')} reversed earlier ${plural(laterBills.length, 'is', 'are')} matched to a bill booked after this month; the credit is taken back in the bill's month: ${named(laterBills)}`);
  }
  if (fromBooks.length) {
    notes.push(`${fromBooks.length} ${plural(fromBooks.length, 'document', 'documents')} reversed earlier ${plural(fromBooks.length, 'is', 'are')} matched to a bill whose credit its own month took from the books, so it is not taken back again: ${named(fromBooks)}`);
  }
  if (reversedAgain.length) {
    notes.push(`${reversedAgain.length} ${plural(reversedAgain.length, 'document', 'documents')} taken back in an earlier month ${plural(reversedAgain.length, 'is', 'are')} reversed again now (a bill unlinked, or a mismatch reopened). That is not reversed again here: add it to 4(B)(2) by hand if it should be: ${named(reversedAgain)}`);
  }
  return { total, documents, notes };
}

/** One filed month of a GSTIN's reclaim ledger. */
export type LedgerMonth = { month: string; reversed: Tax; reclaimed: Tax; balance: Tax };

/** The reclaim ledger of a GSTIN's filed months, in order: reversed (reclaimable), reclaimed, and the running balance. */
export function reclaimLedger(lines: FiledLine[], months: string[]): LedgerMonth[] {
  let balance = noTax();
  return [...months].sort().map((month) => {
    let reversed = noTax();
    let reclaimed = noTax();
    for (const l of lines) {
      if (l.filedMonth !== month) continue;
      if (l.kind === 'REVERSED') reversed = addTax(reversed, l.tax);
      else reclaimed = addTax(reclaimed, l.tax);
    }
    balance = subTax(addTax(balance, reversed), reclaimed);
    return { month, reversed, reclaimed, balance };
  });
}

/**
 * The portal's check of 4(D)(1): no more, head by head, than the statement's closing balance plus this month's
 * reclaimable 4(B)(2). The heads over it, or none.
 */
export function overLedger(reclaimed: Tax, balanceBefore: Tax, reversedNow: Tax): (typeof HEADS)[number][] {
  return HEADS.filter((h) => reclaimed[h].gt(balanceBefore[h].add(reversedNow[h])));
}
