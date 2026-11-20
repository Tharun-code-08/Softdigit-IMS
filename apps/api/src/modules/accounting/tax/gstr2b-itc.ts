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
 * - the credit on lines of matched bills that may not be taken (blocked credit) is reversed in 4(B)(1);
 * - an amendment counts only its change from the original, when the original's GSTR-2B was uploaded here.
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
  documentType: Gstr2bDocumentType;
  /** From b2ba or cdnra. */
  amended: boolean;
  reverseCharge: boolean;
  itcAvailable: boolean;
  status: MatchStatus;
  accepted: boolean;
  tax: Tax;
  /** An amendment's original, from an earlier GSTR-2B uploaded here; null when that 2B is not here. */
  original: Tax | null;
  /** The linked bill's tax, when linked. */
  books: Tax | null;
  /** The linked bill's tax on lines credit may not be taken on. */
  blocked: Tax | null;
};

export type ItcFromGstr2b = {
  /** 4(A)(5): all other credit, as the 2B shows it. */
  others: Tax;
  /** The part of 4(B)(1) from matched bills' blocked credit (reverse charge bills' is added from the books). */
  blocked: Tax;
  /** 4(B)(2). */
  reversed: Tax;
  /** 4(D)(2): credit the portal says is not available. */
  ineligible: Tax;
  /** Where 4(B)(2) comes from. */
  breakdown: { creditNotes: Tax; notInBooks: Tax; aboveBooks: Tax; amendmentsDown: Tax };
  notes: string[];
};

export function itcFromGstr2b(documents: ItcDocument[]): ItcFromGstr2b {
  let others = noTax();
  let blocked = noTax();
  let ineligible = noTax();
  const breakdown = { creditNotes: noTax(), notInBooks: noTax(), aboveBooks: noTax(), amendmentsDown: noTax() };
  const amendedInFull: string[] = [];
  let unconfirmed = 0;

  for (const doc of documents) {
    if (doc.reverseCharge) continue;
    if (doc.amended && !doc.original) amendedInFull.push(doc.label);
    const change = doc.amended && doc.original ? sub(doc.tax, doc.original) : doc.tax;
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
    others = add(others, up);
    breakdown.amendmentsDown = add(breakdown.amendmentsDown, down);

    if (doc.status === 'SUGGESTED' || doc.status === 'MISSING_IN_BOOKS') {
      breakdown.notInBooks = add(breakdown.notInBooks, up);
      if (doc.status === 'SUGGESTED') unconfirmed += 1;
      continue;
    }
    if (doc.status === 'MISMATCH' && !doc.accepted && doc.books) {
      const above = map(doc.tax, (v, head) => Prisma.Decimal.min(up[head], Prisma.Decimal.max(v.sub(doc.books![head]), ZERO)));
      breakdown.aboveBooks = add(breakdown.aboveBooks, above);
    }
    // Blocked credit counted once, with the document itself (an amendment's original already brought it).
    if (doc.blocked && !(doc.amended && doc.original)) blocked = add(blocked, doc.blocked);
  }

  const notes: string[] = [];
  if (amendedInFull.length) {
    notes.push(`${amendedInFull.length} amended document${amendedInFull.length === 1 ? ' is' : 's are'} counted in full, as the GSTR-2B with the original is not uploaded here: ${amendedInFull.slice(0, 5).join(', ')}${amendedInFull.length > 5 ? '…' : ''}`);
  }
  if (unconfirmed) notes.push(`Credit on ${unconfirmed} suggested match${unconfirmed === 1 ? ' is' : 'es are'} reversed until confirmed on the GSTR-2B reconciliation`);
  const reversed = [breakdown.creditNotes, breakdown.notInBooks, breakdown.aboveBooks, breakdown.amendmentsDown].reduce(add, noTax());
  return { others, blocked, reversed, ineligible, breakdown, notes };
}
