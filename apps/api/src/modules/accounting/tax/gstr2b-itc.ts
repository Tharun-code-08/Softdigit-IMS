import { Prisma } from '@prisma/client';
import type { Gstr2bDocumentType, MatchStatus } from './gstr2b';

/**
 * GSTR-3B table 4 from a GSTIN's GSTR-2B for the month (accounting roadmap 2, slice 9.2), the part with no database.
 *
 * Since CBIC Circular 170/02/2022, table 4(A) carries the credit GSTR-2B shows as available, and anything that may not
 * be kept is reversed in 4(B): permanently under 4(B)(1) (section 17(5), rules 38, 42 and 43), otherwise under 4(B)(2).
 * Credit the portal marks as not available (section 16(4), place of supply) is reported in 4(D)(2) and not taken.
 *
 * Here, for the 2B's supplier invoices and notes (reverse charge documents are left to the books, which pay their tax):
 * - invoices and debit notes the portal says credit is available on go to 4(A)(5);
 * - its credit notes are reversed in 4(B)(2), as GSTR-2B part B says;
 * - a document not in the books (or only suggested) is reversed in 4(B)(2) until its bill is booked and matched;
 * - a mismatch not accepted is reversed in 4(B)(2) by what the 2B shows above the bill, tax by tax; an accepted
 *   mismatch keeps the 2B's figure;
 * - the credit on lines of matched bills that may not be taken (blocked credit) is reversed in 4(B)(1), never more than
 *   the document brings;
 * - an amendment counts only its change from the original, when the original's GSTR-2B was uploaded here, whether or
 *   not the amendment itself is matched (its original's bill is, in the earlier month);
 * - a document whose bill was booked in an earlier month filed from the books is left out: that month took its credit;
 * - a document the 2B and the bill disagree on as reverse charge is left out and named: credit under reverse charge
 *   is the books' (4(A)(3)), so it is taken neither twice nor from the wrong side.
 */

const ZERO = new Prisma.Decimal(0);

export type Tax = { igst: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; cess: Prisma.Decimal };
const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const;

export const noTax = (): Tax => ({ igst: ZERO, cgst: ZERO, sgst: ZERO, cess: ZERO });
const add = (a: Tax, b: Tax): Tax => ({ igst: a.igst.add(b.igst), cgst: a.cgst.add(b.cgst), sgst: a.sgst.add(b.sgst), cess: a.cess.add(b.cess) });
const sub = (a: Tax, b: Tax): Tax => ({ igst: a.igst.sub(b.igst), cgst: a.cgst.sub(b.cgst), sgst: a.sgst.sub(b.sgst), cess: a.cess.sub(b.cess) });
const map = (a: Tax, f: (v: Prisma.Decimal, head: (typeof HEADS)[number]) => Prisma.Decimal): Tax => ({ igst: f(a.igst, 'igst'), cgst: f(a.cgst, 'cgst'), sgst: f(a.sgst, 'sgst'), cess: f(a.cess, 'cess') });
const positive = (a: Tax) => map(a, (v) => Prisma.Decimal.max(v, ZERO));
const negativeAsPositive = (a: Tax) => map(a, (v) => Prisma.Decimal.max(v.neg(), ZERO));
export const taxTotal = (a: Tax) => a.igst.add(a.cgst).add(a.sgst).add(a.cess);

export type ItcDocument = {
  /** "MM/102 (29AAFCM4321P1Z2)", for notes. */
  label: string;
  /** The document's identity in its 2B (section, type, party, number, date), kept when the 2B is uploaded again. */
  key?: string;
  documentType: Gstr2bDocumentType;
  /** A bill of entry from the 2B's import section (slice 9.4b): its credit is 4(A)(1), not 4(A)(5). */
  kind?: 'IMPORT';
  /** From b2ba or cdnra, or a bill of entry customs amended. */
  amended: boolean;
  reverseCharge: boolean;
  itcAvailable: boolean;
  status: MatchStatus;
  accepted: boolean;
  tax: Tax;
  /** An amendment's original, from an earlier GSTR-2B uploaded here; null when that 2B is not here. */
  original: Tax | null;
  /**
   * The original's credit was taken in its month, with credit available and not under reverse charge: it was matched
   * there (even if its bill or bill of entry was voided since), or it is itself an amendment of one whose credit was.
   */
  originalTaken?: boolean;
  /** The linked bill's tax, when linked. */
  books: Tax | null;
  /** Whether the linked bill (or return) is under reverse charge in the books; null when not linked. */
  booksReverseCharge: boolean | null;
  /** The linked bill (or return) was booked in an earlier month whose GSTR-3B took its credit from the books. */
  takenFromBooks: boolean;
  /** The linked bill's (or bill of entry's) tax on lines credit may not be taken on. */
  blocked: Tax | null;
};

export type ItcFromGstr2b = {
  /** 4(A)(5): all other credit, as the 2B shows it. */
  others: Tax;
  /** The part of 4(B)(1) from matched bills' blocked credit (reverse charge bills' is added from the books). */
  blocked: Tax;
  /** 4(A)(1): imports of goods, as the 2B's import section shows them (slice 9.4b). */
  importGoods: Tax;
  /** The part of 4(B)(1) from the blocked credit of the bills of entry matched to it. */
  importBlocked: Tax;
  /** 4(B)(2). */
  reversed: Tax;
  /** 4(D)(2): credit the portal says is not available. */
  ineligible: Tax;
  /** Where 4(B)(2) comes from. */
  breakdown: { creditNotes: Tax; notInBooks: Tax; aboveBooks: Tax; amendmentsDown: Tax };
  /**
   * Document by document, the part of 4(B)(2) that can be taken back in a later month under 4(D)(1) (slice 9.7): a
   * document not in the books, once its bill is matched; tax above the bill, once the mismatch is accepted or the bill
   * corrected. Credit notes and downward amendments are not taken back. Only documents with a key.
   */
  reversals: ItcReversal[];
  notes: string[];
};

export type ItcReversal = { key: string; label: string; reason: 'NOT_IN_BOOKS' | 'ABOVE_BOOKS'; tax: Tax };

/**
 * Blocked credit, at most what the document brings: as it is when it fits head by head; else (the 2B shows less, or
 * other heads, IGST where the bill has CGST and SGST) no more in all than the document brings, in the heads it brings it.
 */
function cappedAt(blocked: Tax, up: Tax): Tax {
  if (HEADS.every((h) => blocked[h].lte(up[h]))) return blocked;
  const total = Prisma.Decimal.min(taxTotal(blocked), taxTotal(up));
  const of = taxTotal(up);
  if (of.lte(0)) return noTax();
  return map(up, (v) => v.mul(total).div(of).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP));
}

export function itcFromGstr2b(documents: ItcDocument[]): ItcFromGstr2b {
  let others = noTax();
  let blocked = noTax();
  let importGoods = noTax();
  let importBlocked = noTax();
  let ineligible = noTax();
  const breakdown = { creditNotes: noTax(), notInBooks: noTax(), aboveBooks: noTax(), amendmentsDown: noTax() };
  const reversals: ItcReversal[] = [];
  const reversal = (doc: ItcDocument, reason: ItcReversal['reason'], tax: Tax) => {
    if (doc.key && taxTotal(tax).gt(0)) reversals.push({ key: doc.key, label: doc.label, reason, tax });
  };
  const amendedInFull: string[] = [];
  const takenEarlier: string[] = [];
  const reverseChargeIn2bOnly: string[] = [];
  const reverseChargeInBooksOnly: string[] = [];
  let unconfirmed = 0;

  for (const doc of documents) {
    if (doc.takenFromBooks) {
      takenEarlier.push(doc.label);
      continue;
    }
    // Reverse charge credit is the books' (4(A)(3), on tax they pay): a document either side calls reverse charge is
    // not taken here, and one the two sides disagree on is named.
    if (doc.reverseCharge || doc.booksReverseCharge) {
      if (doc.reverseCharge && doc.booksReverseCharge === false) reverseChargeIn2bOnly.push(doc.label);
      if (!doc.reverseCharge && doc.booksReverseCharge) reverseChargeInBooksOnly.push(doc.label);
      continue;
    }
    if (doc.amended && !doc.original) amendedInFull.push(doc.label);
    // An amendment counts its change from an original whose credit was taken; otherwise it stands on its own.
    const changeOnly = doc.amended && doc.original !== null && doc.originalTaken === true;
    const change = changeOnly ? sub(doc.tax, doc.original!) : doc.tax;
    const up = positive(change);
    const down = negativeAsPositive(change);

    if (!doc.itcAvailable) {
      if (doc.documentType !== 'CREDIT_NOTE') ineligible = add(ineligible, up);
      continue;
    }
    if (doc.documentType === 'CREDIT_NOTE') {
      // A credit note takes credit back (part B of the 2B); an amendment lowering it gives some back.
      breakdown.creditNotes = add(breakdown.creditNotes, up);
      others = add(others, down);
      continue;
    }
    // A bill of entry's credit is imports of goods, 4(A)(1); everything after is as for an invoice.
    const imported = doc.kind === 'IMPORT';
    if (imported) importGoods = add(importGoods, up);
    else others = add(others, up);
    breakdown.amendmentsDown = add(breakdown.amendmentsDown, down);
    // An amendment of a document whose credit was taken in an earlier month changes what was taken then; the
    // original's bill is matched there, so the amendment itself is not, and is not "not in the books". Its blocked
    // credit came with the original.
    if (changeOnly) continue;

    if (doc.status === 'SUGGESTED' || doc.status === 'MISSING_IN_BOOKS') {
      breakdown.notInBooks = add(breakdown.notInBooks, up);
      reversal(doc, 'NOT_IN_BOOKS', up);
      if (doc.status === 'SUGGESTED') unconfirmed += 1;
      continue;
    }
    if (doc.status === 'MISMATCH' && !doc.accepted && doc.books) {
      const above = map(doc.tax, (v, head) => Prisma.Decimal.min(up[head], Prisma.Decimal.max(v.sub(doc.books![head]), ZERO)));
      breakdown.aboveBooks = add(breakdown.aboveBooks, above);
      reversal(doc, 'ABOVE_BOOKS', above);
    }
    // Blocked credit, never more than the document brings to 4(A).
    if (doc.blocked) {
      if (imported) importBlocked = add(importBlocked, cappedAt(doc.blocked, up));
      else blocked = add(blocked, cappedAt(doc.blocked, up));
    }
  }

  const notes: string[] = [];
  if (amendedInFull.length) {
    notes.push(`${amendedInFull.length} amended document${amendedInFull.length === 1 ? ' is' : 's are'} counted in full, as the GSTR-2B with the original is not uploaded here: ${amendedInFull.slice(0, 5).join(', ')}${amendedInFull.length > 5 ? '…' : ''}`);
  }
  if (unconfirmed) notes.push(`Credit on ${unconfirmed} suggested match${unconfirmed === 1 ? ' is' : 'es are'} reversed until confirmed on the GSTR-2B reconciliation`);
  const named = (labels: string[]) => `${labels.slice(0, 5).join(', ')}${labels.length > 5 ? '…' : ''}`;
  if (takenEarlier.length) {
    notes.push(
      `${takenEarlier.length} document${takenEarlier.length === 1 ? ' is' : 's are'} for bills booked in an earlier month whose GSTR-3B took credit from the books (no GSTR-2B uploaded for it); that credit is not taken again here. If that month's GSTR-3B was filed as its GSTR-2B showed instead, upload that month's GSTR-2B here and the credit is taken: ${named(takenEarlier)}`,
    );
  }
  if (reverseChargeIn2bOnly.length) {
    notes.push(`${reverseChargeIn2bOnly.length} document${reverseChargeIn2bOnly.length === 1 ? ' is' : 's are'} under reverse charge in GSTR-2B but not in the books; no credit is taken on ${reverseChargeIn2bOnly.length === 1 ? 'it' : 'them'} until the bill is corrected (tax paid under reverse charge is credit in 4(A)(3)): ${named(reverseChargeIn2bOnly)}`);
  }
  if (reverseChargeInBooksOnly.length) {
    notes.push(`${reverseChargeInBooksOnly.length} bill${reverseChargeInBooksOnly.length === 1 ? ' is' : 's are'} under reverse charge in the books but not in GSTR-2B; ${reverseChargeInBooksOnly.length === 1 ? 'its' : 'their'} credit stays in 4(A)(3) from the books. Correct the bill, or ask the supplier to amend: ${named(reverseChargeInBooksOnly)}`);
  }
  const reversed = [breakdown.creditNotes, breakdown.notInBooks, breakdown.aboveBooks, breakdown.amendmentsDown].reduce(add, noTax());
  return { others, blocked, importGoods, importBlocked, reversed, ineligible, breakdown, reversals, notes };
}
