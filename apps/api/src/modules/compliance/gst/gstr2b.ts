import { Prisma } from '@prisma/client';
import { reportCsvCell } from '../../reports/report-csv';

/**
 * GSTR-2B reconciliation (accounting roadmap 2, slice 9.1), the parts with no database: reading the GSTR-2B JSON the
 * GST portal gives, matching its supplier documents to bills and supplier returns, and working out where each stands.
 *
 * Input tax credit may only be taken on supplier invoices that appear in GSTR-2B (section 16(2)(aa) of the CGST Act),
 * so each document in it is matched to the bill it should have been booked as, and each bill with GST is checked for
 * a document in it.
 */

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);

/** Each amount may differ by up to a rupee, for rounding, and still match. */
export const TOLERANCE = new Prisma.Decimal(1);
/** A document number is reused each year, so a bill more than this far from the 2B document's date is another one. */
const SAME_NUMBER_MAX_DAYS = 366;
/** Without the same number, a bill this close in date with the same amounts is suggested. */
const SUGGEST_MAX_DAYS = 3;

export type Gstr2bDocumentType = 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE' | 'BILL_OF_ENTRY';
/** The supplier sections reconciled here, matched to bills and supplier returns. */
export const RECONCILED_SECTIONS = ['b2b', 'b2ba', 'cdnr', 'cdnra'] as const;
/** The import sections (slice 9.4b), matched to bills of entry: goods from abroad (impg) and from SEZ units (impgsez). */
export const IMPORT_SECTIONS = ['impg', 'impgsez'] as const;
/** The other sections (ISD, e-commerce) are counted and left for a later slice. */
export type Gstr2bSection = (typeof RECONCILED_SECTIONS)[number] | (typeof IMPORT_SECTIONS)[number];

export type Amounts = { taxable: Prisma.Decimal; igst: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; cess: Prisma.Decimal };

export type ParsedDocument = Amounts & {
  section: Gstr2bSection;
  documentType: Gstr2bDocumentType;
  /** The supplier's GSTIN; a bill of entry has one only when it is for goods from an SEZ unit. */
  supplierGstin: string | null;
  supplierName: string | null;
  number: string;
  numberKey: string;
  originalNumber: string | null;
  /** YYYY-MM-DD. */
  date: string;
  placeOfSupply: string | null;
  reverseCharge: boolean;
  itcAvailable: boolean;
  itcReason: string | null;
  supplierFiledOn: string | null;
  supplierPeriod: string | null;
  value: Prisma.Decimal;
  /** A bill of entry: its port of import, and whether customs amended it (the number, date and port stay). */
  portCode?: string | null;
  amended?: boolean;
};

export type Parsed2b = {
  gstin: string;
  /** YYYY-MM. */
  period: string;
  generatedOn: string | null;
  documents: ParsedDocument[];
  /** Documents in sections not reconciled here, by section. */
  skipped: Record<string, number>;
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A month (YYYY-MM) as "Nov 2026". */
export const monthName = (period: string) => `${MONTH_NAMES[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;

/** A GSTR-2B file that cannot be read, with what is wrong in words. */
export class Gstr2bFileError extends Error {}
/** A GSTR-2B with more documents than can be reconciled at once: found while reading, before the rest is read. */
export class Gstr2bTooLargeError extends Gstr2bFileError {}

/** A document number upper-cased with everything but letters and digits removed, as supplier bills compare them. */
export function numberKey(number: string | null | undefined): string {
  return (number ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** The digits of a number without leading zeros ("INV/0042" and "42" both give "42"): suggestions, and bills of entry. */
export function digitsKey(number: string | null | undefined): string {
  return (number ?? '').replace(/\D/g, '').replace(/^0+/, '');
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

function amount(v: unknown, where: string): Prisma.Decimal {
  if (v === undefined || v === null || v === '') return ZERO;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new Gstr2bFileError(`${where}: "${String(v)}" is not an amount`);
  return new Prisma.Decimal(n).toDecimalPlaces(2);
}

/** The portal's dd-mm-yyyy as YYYY-MM-DD; null when absent. */
function portalDate(v: unknown, where: string): string | null {
  const raw = text(v);
  if (!raw) return null;
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw);
  if (!m) throw new Gstr2bFileError(`${where}: "${raw}" is not a date (dd-mm-yyyy)`);
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Gstr2bFileError(`${where}: "${raw}" is not a date`);
  return date.toISOString().slice(0, 10);
}

/** A document's amounts: its own totals when the 2B gives them, else its items added up. */
function documentAmounts(doc: Json, where: string): Amounts {
  const fields = ['txval', 'igst', 'cgst', 'sgst', 'cess'] as const;
  const own = fields.some((f) => doc[f] !== undefined);
  const source = own ? [doc] : list(doc.items).filter(isObject);
  const sum = (f: (typeof fields)[number]) => source.reduce<Prisma.Decimal>((s, item) => s.add(amount(item[f], where)), ZERO);
  return { taxable: sum('txval'), igst: sum('igst'), cgst: sum('cgst'), sgst: sum('sgst'), cess: sum('cess') };
}

/** How many documents an entry of a section holds (a supplier's invoices, an ISD distributor's documents…). */
function countDocuments(entries: unknown[]): number {
  return entries.reduce<number>((n, e) => {
    if (!isObject(e)) return n + 1;
    const inner = [e.inv, e.nt, e.doclist, e.boe].find(Array.isArray) as unknown[] | undefined;
    return n + (inner ? inner.length : 1);
  }, 0);
}

/**
 * Reads the GSTR-2B JSON the GST portal gives (one file, or the several files a large 2B comes in, which must all be
 * for the same GSTIN and month): supplier invoices (b2b), credit and debit notes (cdnr), and their amendments (b2ba,
 * cdnra); and bills of entry (slice 9.4b) for goods from abroad (impg, a flat list) and from SEZ units (impgsez, by
 * unit). ISD and e-commerce documents are counted, not read.
 *
 * Files are read one at a time (a file's text is asked for only when it is reached), and reading stops at the first
 * document past `maxDocuments`, so an upload far larger than can be reconciled never fills memory with documents.
 */
export function parseGstr2b(files: { name: string; content: string | (() => string) }[], maxDocuments = Number.POSITIVE_INFINITY): Parsed2b {
  if (!files.length) throw new Gstr2bFileError('Choose the GSTR-2B JSON file downloaded from the GST portal');
  let gstin: string | null = null;
  let period: string | null = null;
  let generatedOn: string | null = null;
  const documents: ParsedDocument[] = [];
  const skipped: Record<string, number> = {};
  const seen = new Set<string>();
  // Where each bill of entry is in `documents`, so its amendment in the same 2B can take its place.
  const entryAt = new Map<string, number>();

  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse((typeof file.content === 'function' ? file.content() : file.content).replace(/^\uFEFF/, ''));
    } catch {
      throw new Gstr2bFileError(`${file.name} is not a JSON file. Download GSTR-2B from the GST portal as JSON`);
    }
    const data = isObject(raw) && isObject(raw.data) ? raw.data : raw;
    if (!isObject(data) || !text(data.gstin) || !text(data.rtnprd)) {
      throw new Gstr2bFileError(`${file.name} is not a GSTR-2B: it has no GSTIN or return period`);
    }
    const fileGstin = text(data.gstin)!.toUpperCase();
    const rtnprd = text(data.rtnprd)!;
    const pm = /^(\d{2})(\d{4})$/.exec(rtnprd);
    if (!pm || Number(pm[1]) < 1 || Number(pm[1]) > 12) throw new Gstr2bFileError(`${file.name}: the return period "${rtnprd}" is not MMYYYY`);
    const filePeriod = `${pm[2]}-${pm[1]}`;
    if (gstin && (gstin !== fileGstin || period !== filePeriod)) {
      throw new Gstr2bFileError(`${file.name} is for ${fileGstin}, ${filePeriod}, but the other files are for ${gstin}, ${period}. Upload one GSTIN and month at a time`);
    }
    gstin = fileGstin;
    period = filePeriod;
    generatedOn ??= portalDate(data.gendt, `${file.name} generation date`);

    const docdata = isObject(data.docdata) ? data.docdata : {};
    for (const [section, entries] of Object.entries(docdata)) {
      if ((IMPORT_SECTIONS as readonly string[]).includes(section)) {
        // Bills of entry: impg lists them; impgsez lists SEZ units (ctin, trdnm), each with its bills of entry (boe).
        const fromSez = section === 'impgsez';
        const groups: Json[] = fromSez ? list(entries).filter(isObject) : [{ boe: list(entries) }];
        for (const group of groups) {
          const supplierGstin = fromSez ? (text(group.ctin)?.toUpperCase() ?? null) : null;
          if (fromSez && !supplierGstin) throw new Gstr2bFileError(`${file.name}: an SEZ unit in impgsez has no GSTIN (ctin)`);
          for (const doc of list(group.boe).filter(isObject)) {
            const number = text(doc.boenum);
            const portCode = text(doc.portcode)?.toUpperCase() ?? null;
            const where = `${file.name}, ${section} bill of entry ${number ?? '(no number)'}`;
            if (!number) throw new Gstr2bFileError(`${where}: the bill of entry has no number`);
            if (!portCode) throw new Gstr2bFileError(`${where}: the bill of entry has no port code`);
            const date = portalDate(doc.boedt, where);
            if (!date) throw new Gstr2bFileError(`${where}: the bill of entry has no date`);
            const key = `${section}|BILL_OF_ENTRY|${portCode}|${digitsKey(number)}|${date}`;
            const amended = text(doc.isamd)?.toUpperCase() === 'Y';
            // The same bill of entry twice in one 2B: its amendment replaces the original (it keeps the port, number and
            // date); any other repeat is dropped.
            const at = entryAt.get(key);
            if (at !== undefined && !(amended && !documents[at].amended)) continue;
            if (at === undefined && documents.length >= maxDocuments) {
              throw new Gstr2bTooLargeError(`This GSTR-2B has more than ${maxDocuments.toLocaleString('en-IN')} documents; up to ${maxDocuments.toLocaleString('en-IN')} can be reconciled at once`);
            }
            const amounts = documentAmounts(doc, where);
            const entry: ParsedDocument = {
              section: section as Gstr2bSection,
              documentType: 'BILL_OF_ENTRY',
              supplierGstin,
              supplierName: fromSez ? text(group.trdnm) : null,
              number,
              numberKey: digitsKey(number),
              originalNumber: null,
              date,
              placeOfSupply: null,
              reverseCharge: false,
              // Credit on imports is always available (IGST paid at customs).
              itcAvailable: true,
              itcReason: null,
              supplierFiledOn: null,
              supplierPeriod: null,
              ...amounts,
              value: amounts.taxable.add(amounts.igst).add(amounts.cess),
              portCode,
              amended,
            };
            if (at === undefined) {
              entryAt.set(key, documents.length);
              documents.push(entry);
            } else {
              documents[at] = entry;
            }
          }
        }
        continue;
      }
      if (!(RECONCILED_SECTIONS as readonly string[]).includes(section)) {
        const n = countDocuments(list(entries));
        if (n) skipped[section] = (skipped[section] ?? 0) + n;
        continue;
      }
      const notes = section === 'cdnr' || section === 'cdnra';
      const amended = section === 'b2ba' || section === 'cdnra';
      for (const supplier of list(entries).filter(isObject)) {
        const supplierGstin = text(supplier.ctin)?.toUpperCase();
        if (!supplierGstin) throw new Gstr2bFileError(`${file.name}: a supplier in ${section} has no GSTIN (ctin)`);
        for (const doc of list(notes ? supplier.nt : supplier.inv).filter(isObject)) {
          const number = text(notes ? doc.ntnum : doc.inum);
          const where = `${file.name}, ${section} ${supplierGstin} ${number ?? '(no number)'}`;
          if (!number) throw new Gstr2bFileError(`${where}: the document has no number`);
          const date = portalDate(doc.dt, where);
          if (!date) throw new Gstr2bFileError(`${where}: the document has no date`);
          const documentType: Gstr2bDocumentType = !notes ? 'INVOICE' : text(doc.typ)?.toUpperCase() === 'D' ? 'DEBIT_NOTE' : 'CREDIT_NOTE';
          const key = `${section}|${documentType}|${supplierGstin}|${numberKey(number)}|${date}`;
          if (seen.has(key)) continue;
          if (documents.length >= maxDocuments) {
            throw new Gstr2bTooLargeError(`This GSTR-2B has more than ${maxDocuments.toLocaleString('en-IN')} documents; up to ${maxDocuments.toLocaleString('en-IN')} can be reconciled at once`);
          }
          seen.add(key);
          const itc = text(doc.itcavl)?.toUpperCase();
          documents.push({
            section: section as Gstr2bSection,
            documentType,
            supplierGstin,
            supplierName: text(supplier.trdnm),
            number,
            numberKey: numberKey(number),
            originalNumber: amended ? text(notes ? doc.ontnum : doc.oinum) : null,
            date,
            placeOfSupply: text(doc.pos),
            reverseCharge: text(doc.rev)?.toUpperCase() === 'Y',
            itcAvailable: itc === undefined || itc === 'Y',
            itcReason: text(doc.rsn),
            supplierFiledOn: portalDate(supplier.supfildt, `${where} filing date`),
            supplierPeriod: text(supplier.supprd),
            ...documentAmounts(doc, where),
            value: amount(doc.val, where),
          });
        }
      }
    }
  }
  return { gstin: gstin!, period: period!, generatedOn, documents, skipped };
}

// ------------------------------------------------------------------------------------------------- matching

/** A bill, supplier return or bill of entry (slice 9.4b) as matching sees it. */
export type BookDocument = Amounts & {
  id: string;
  kind: 'BILL' | 'RETURN' | 'BILL_OF_ENTRY';
  /** Our own number (BILL-00012, SR-00003). */
  number: string;
  /** The supplier's number: the bill's supplier invoice number, or the supplier's credit note on a return. */
  supplierNumber: string | null;
  /** The supplier's invoice date when recorded, else our own date. YYYY-MM-DD. */
  date: string;
  /** Our own date (the bill's or the return's), which the GST registers and GSTR-3B file it under. YYYY-MM-DD. */
  bookedOn?: string;
  supplierId: string | null;
  supplierName: string;
  supplierGstin: string | null;
  reverseCharge: boolean;
  /** Matched to a document in another month's 2B: that month (YYYY-MM). */
  matchedIn: string | null;
  /** A bill of entry's port of import: what it is told apart by, as a bill is by its supplier's GSTIN. */
  portCode?: string | null;
};

/** A 2B document as matching sees it, with its stored link and acceptance. */
export type PortalDocument = Omit<ParsedDocument, 'section' | 'value' | 'itcReason' | 'supplierFiledOn' | 'supplierPeriod' | 'originalNumber' | 'placeOfSupply'> & {
  id: string;
  supplierBillId: string | null;
  supplierReturnId: string | null;
  /** A bill of entry's link (slice 9.4b). */
  billOfEntryId?: string | null;
  accepted: boolean;
  /** Someone unlinked it from its match: it is not offered a bill again until they link one by hand. */
  unlinked?: boolean;
};

export type DifferenceField = 'date' | 'taxable' | 'igst' | 'cgst' | 'sgst' | 'cess' | 'reverseCharge';
export type Difference = { field: DifferenceField; portal: string; books: string };
export type MatchStatus = 'MATCHED' | 'MISMATCH' | 'SUGGESTED' | 'MISSING_IN_BOOKS';

/**
 * Which kind of book document a 2B document is booked as: invoices and debit notes as bills, credit notes as returns,
 * bills of entry as bills of entry.
 */
export const bookKindFor = (type: Gstr2bDocumentType): BookDocument['kind'] => (type === 'CREDIT_NOTE' ? 'RETURN' : type === 'BILL_OF_ENTRY' ? 'BILL_OF_ENTRY' : 'BILL');

/** The book document a 2B document is linked to, of whichever kind. */
export const linkOf = (p: Pick<PortalDocument, 'supplierBillId' | 'supplierReturnId' | 'billOfEntryId'>): string | null => p.supplierBillId ?? p.supplierReturnId ?? p.billOfEntryId ?? null;

/** Whether an upload's import section was read (slice 9.4b): a 2B uploaded before only counted it, under skipped. */
export const importsRead = (skipped: Prisma.JsonValue | undefined): boolean => {
  const counted = typeof skipped === 'object' && skipped !== null && !Array.isArray(skipped) ? skipped : {};
  return !IMPORT_SECTIONS.some((section) => section in counted);
};

/**
 * Whether a book document's credit was taken from the books in an earlier month's GSTR-3B, so a 2B that shows it now
 * does not take it again: booked before `month`, in a month with no GSTR-2B uploaded; for a bill of entry, also in one
 * whose 2B's import section was not read (uploaded before slice 9.4b), as that month's 4(A)(1) was from the books.
 */
export function creditTakenFromBooks(book: Pick<BookDocument, 'kind' | 'date' | 'bookedOn'>, month: string, months2b: ReadonlySet<string>, monthsImportsRead: ReadonlySet<string>): boolean {
  const booked = (book.bookedOn ?? book.date).slice(0, 7);
  if (booked >= month) return false;
  return book.kind === 'BILL_OF_ENTRY' ? !monthsImportsRead.has(booked) : !months2b.has(booked);
}

/** The same party: a bill's supplier GSTIN, or a bill of entry's port. */
const sameParty = (portal: PortalDocument, book: BookDocument) =>
  book.kind === 'BILL_OF_ENTRY' ? (book.portCode ?? null) === (portal.portCode ?? null) : book.supplierGstin === portal.supplierGstin;

/** The same number: a bill's case and punctuation ignored, within a year; a bill of entry's digits, on the same day. */
const sameNumber = (portal: PortalDocument, book: BookDocument) =>
  book.kind === 'BILL_OF_ENTRY' ? digitsKey(book.supplierNumber) === portal.numberKey && book.date === portal.date : numberKey(book.supplierNumber) === portal.numberKey && days(book.date, portal.date) <= SAME_NUMBER_MAX_DAYS;

const days = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
const totalTax = (a: Amounts) => a.igst.add(a.cgst).add(a.sgst).add(a.cess);
const within = (a: Prisma.Decimal, b: Prisma.Decimal) => a.sub(b).abs().lte(TOLERANCE);

/** Where a 2B document and a bill (or return) differ: date, taxable value, each tax and reverse charge. */
export function compareDocuments(portal: Amounts & { date: string; reverseCharge: boolean }, book: Amounts & { date: string; reverseCharge: boolean }): Difference[] {
  const out: Difference[] = [];
  if (portal.date !== book.date) out.push({ field: 'date', portal: portal.date, books: book.date });
  for (const field of ['taxable', 'igst', 'cgst', 'sgst', 'cess'] as const) {
    if (!within(portal[field], book[field])) out.push({ field, portal: portal[field].toFixed(2), books: book[field].toFixed(2) });
  }
  if (portal.reverseCharge !== book.reverseCharge) out.push({ field: 'reverseCharge', portal: portal.reverseCharge ? 'Yes' : 'No', books: book.reverseCharge ? 'Yes' : 'No' });
  return out;
}

/** Whether a book document could be booked as this 2B document at all: same party and kind, still free. */
const candidate = (portal: PortalDocument, book: BookDocument, taken: Set<string>) =>
  !taken.has(book.id) && !book.matchedIn && book.kind === bookKindFor(portal.documentType) && sameParty(portal, book);

/**
 * Automatic matching: each 2B document not yet linked goes to the free bill (or return) of the same supplier GSTIN
 * with the same number, case and punctuation ignored; the nearest in date when several, and none more than a year
 * apart (numbers start again each year). A bill of entry goes to the books' bill of entry of the same port, number and
 * date. One book document per 2B document. Returns 2B document id → book id.
 */
export function autoMatch(portal: PortalDocument[], books: BookDocument[]): Map<string, string> {
  const taken = new Set<string>([...portal.map(linkOf).filter((id): id is string => Boolean(id))]);
  const out = new Map<string, string>();
  const open = portal.filter((p) => !linkOf(p) && p.numberKey).sort((a, b) => a.date.localeCompare(b.date) || a.numberKey.localeCompare(b.numberKey));
  for (const p of open) {
    const best = books
      .filter((b) => candidate(p, b, taken) && sameNumber(p, b))
      .sort((a, b) => days(a.date, p.date) - days(b.date, p.date))[0];
    if (best) {
      out.set(p.id, best.id);
      taken.add(best.id);
    }
  }
  return out;
}

/**
 * Suggestions for 2B documents left unlinked: a free bill (or return) of the same supplier GSTIN with the same
 * taxable value and tax, and either the same digits in its number ("INV/0042" for "42") or a date within 3 days.
 * Someone confirms them; they are never linked on their own. Returns 2B document id → book id.
 */
export function suggestMatches(portal: PortalDocument[], books: BookDocument[]): Map<string, string> {
  const taken = new Set<string>([...portal.map(linkOf).filter((id): id is string => Boolean(id))]);
  const out = new Map<string, string>();
  // A document someone unlinked is not suggested back to the bill they took it off (nor another): they link it by hand.
  const open = portal.filter((p) => !linkOf(p) && !p.unlinked).sort((a, b) => a.date.localeCompare(b.date) || a.numberKey.localeCompare(b.numberKey));
  for (const p of open) {
    const digits = digitsKey(p.number);
    const scored = books
      .filter((b) => candidate(p, b, taken) && within(b.taxable, p.taxable) && within(totalTax(b), totalTax(p)))
      .map((b) => ({ b, sameDigits: Boolean(digits) && digitsKey(b.supplierNumber) === digits, gap: days(b.date, p.date) }))
      .filter((s) => s.sameDigits || s.gap <= SUGGEST_MAX_DAYS)
      .sort((x, y) => Number(y.sameDigits) - Number(x.sameDigits) || x.gap - y.gap);
    if (scored[0]) {
      out.set(p.id, scored[0].b.id);
      taken.add(scored[0].b.id);
    }
  }
  return out;
}

export type ReconciledRow = {
  id: string;
  status: MatchStatus;
  accepted: boolean;
  /** The linked (or suggested) book document. */
  bookId: string | null;
  differences: Difference[];
  /** Why the row stands as it does, when that needs saying. */
  note: string | null;
};

/**
 * Where each 2B document stands: linked and equal (matched), linked but different (mismatch), unlinked with a likely
 * bill (suggested), or with nothing in the books. `books` holds the live book documents; a link to one no longer
 * among them (voided) counts as nothing in the books.
 */
export function reconcile(portal: PortalDocument[], books: BookDocument[], voided: Map<string, string> = new Map()): { rows: ReconciledRow[]; suggestions: Map<string, string> } {
  const byId = new Map(books.map((b) => [b.id, b]));
  const linked = portal.map((p) => {
    const linkId = linkOf(p);
    return linkId && !byId.has(linkId) ? { ...p, supplierBillId: null, supplierReturnId: null, billOfEntryId: null } : p;
  });
  const suggestions = suggestMatches(linked, books);
  const rows = portal.map((p): ReconciledRow => {
    const linkId = linkOf(p);
    const book = linkId ? byId.get(linkId) : undefined;
    if (book) {
      const differences = compareDocuments(p, book);
      return { id: p.id, status: differences.length ? 'MISMATCH' : 'MATCHED', accepted: p.accepted && differences.length > 0, bookId: book.id, differences, note: null };
    }
    const gone = linkId ? voided.get(linkId) : undefined;
    const voidedNote = gone ? `It was matched to ${gone}, which has since been voided` : null;
    const suggested = suggestions.get(p.id);
    if (suggested) {
      return { id: p.id, status: 'SUGGESTED', accepted: false, bookId: suggested, differences: compareDocuments(p, byId.get(suggested)!), note: voidedNote };
    }
    const elsewhere = p.numberKey ? books.find((b) => b.matchedIn && b.kind === bookKindFor(p.documentType) && sameParty(p, b) && sameNumber(p, b)) : undefined;
    return {
      id: p.id,
      status: 'MISSING_IN_BOOKS',
      accepted: p.accepted,
      bookId: null,
      differences: [],
      note: voidedNote ?? (elsewhere ? `${elsewhere.number} has this number but is already matched in the GSTR-2B for ${monthName(elsewhere.matchedIn!)}` : null),
    };
  });
  return { rows, suggestions };
}

// ------------------------------------------------------------------------------------------------- summary

export type ItcAmounts = { igst: string; cgst: string; sgst: string; cess: string; total: string };
const itc = (a: Amounts): ItcAmounts => ({ igst: a.igst.toFixed(2), cgst: a.cgst.toFixed(2), sgst: a.sgst.toFixed(2), cess: a.cess.toFixed(2), total: totalTax(a).toFixed(2) });
const zeroAmounts = (): Amounts => ({ taxable: ZERO, igst: ZERO, cgst: ZERO, sgst: ZERO, cess: ZERO });
const addSigned = (to: Amounts, a: Amounts, sign: 1 | -1): Amounts => ({
  taxable: to.taxable.add(a.taxable.mul(sign)),
  igst: to.igst.add(a.igst.mul(sign)),
  cgst: to.cgst.add(a.cgst.mul(sign)),
  sgst: to.sgst.add(a.sgst.mul(sign)),
  cess: to.cess.add(a.cess.mul(sign)),
});

/**
 * The 2B's credit (documents the portal says credit is available on, credit notes taken off), the part of it on
 * documents matched to the books (or whose difference was accepted), and the counts by status.
 */
export function summarise(portal: (PortalDocument & { itcAvailable: boolean })[], rows: ReconciledRow[], missingIn2b: number) {
  const byId = new Map(portal.map((p) => [p.id, p]));
  let available = zeroAmounts();
  let matched = zeroAmounts();
  const counts: Record<MatchStatus, number> & { accepted: number; missingIn2b: number } = { MATCHED: 0, MISMATCH: 0, SUGGESTED: 0, MISSING_IN_BOOKS: 0, accepted: 0, missingIn2b };
  for (const row of rows) {
    const p = byId.get(row.id)!;
    counts[row.status] += 1;
    if (row.accepted) counts.accepted += 1;
    if (!p.itcAvailable) continue;
    const sign = p.documentType === 'CREDIT_NOTE' ? -1 : 1;
    available = addSigned(available, p, sign);
    if (row.status === 'MATCHED' || (row.status === 'MISMATCH' && row.accepted)) matched = addSigned(matched, p, sign);
  }
  return { counts, itcIn2b: itc(available), itcMatched: itc(matched) };
}

/** Tax on bills (less supplier returns) dated in the month, as the books have it. */
export function booksTax(books: BookDocument[], from: string, to: string): ItcAmounts {
  let sum = zeroAmounts();
  for (const b of books) if (b.date >= from && b.date <= to) sum = addSigned(sum, b, b.kind === 'RETURN' ? -1 : 1);
  return itc(sum);
}

// ------------------------------------------------------------------------------------------------- CSV

export type CsvRow = {
  status: MatchStatus | 'MISSING_IN_2B';
  accepted: boolean;
  documentType: string;
  supplierGstin: string | null;
  supplierName: string | null;
  number: string | null;
  date: string | null;
  taxable: string;
  igst: string;
  cgst: string;
  sgst: string;
  cess: string;
  itcAvailable: boolean | null;
  bookNumber: string | null;
  differences: Difference[];
  note: string | null;
};

const STATUS_LABEL: Record<CsvRow['status'], string> = {
  MATCHED: 'Matched',
  MISMATCH: 'Mismatch',
  SUGGESTED: 'Suggested match',
  MISSING_IN_BOOKS: 'Not in the books',
  MISSING_IN_2B: 'Not in GSTR-2B',
};
export const FIELD_LABEL: Record<DifferenceField, string> = { date: 'Date', taxable: 'Taxable value', igst: 'IGST', cgst: 'CGST', sgst: 'SGST', cess: 'Cess', reverseCharge: 'Reverse charge' };

/** The reconciliation as CSV, one line per 2B document and per bill missing from the 2B, to chase suppliers with. */
export function reconciliationCsv(rows: CsvRow[]): string {
  const header = ['Status', 'Accepted', 'Document', 'Supplier GSTIN', 'Supplier', 'Number', 'Date', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess', 'ITC available', 'Bill or return', 'Differences', 'Note'];
  const lines = rows.map((r) => [
    STATUS_LABEL[r.status],
    r.accepted ? 'Yes' : '',
    r.documentType,
    r.supplierGstin,
    r.supplierName,
    r.number,
    r.date,
    r.taxable,
    r.igst,
    r.cgst,
    r.sgst,
    r.cess,
    r.itcAvailable === null ? '' : r.itcAvailable ? 'Yes' : 'No',
    r.bookNumber,
    r.differences.map((d) => `${FIELD_LABEL[d.field]}: 2B ${d.portal}, books ${d.books}`).join('; '),
    r.note,
  ]);
  return `${[header, ...lines].map((line) => line.map((cell) => reportCsvCell(cell ?? '')).join(',')).join('\n')}\n`;
}

export const toAmounts = (v: { taxable: Prisma.Decimal.Value; igst: Prisma.Decimal.Value; cgst: Prisma.Decimal.Value; sgst: Prisma.Decimal.Value; cess: Prisma.Decimal.Value }): Amounts => ({
  taxable: D(v.taxable),
  igst: D(v.igst),
  cgst: D(v.cgst),
  sgst: D(v.sgst),
  cess: D(v.cess),
});
