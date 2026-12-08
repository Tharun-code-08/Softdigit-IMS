import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, BillOfEntryStatus, Prisma, ReturnStatus, SupplierBillStatus } from '@prisma/client';
import { isValidGstin } from '../../../common/utils/gstin';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import {
  autoMatch,
  bookKindFor,
  booksTax,
  type BookDocument,
  compareDocuments,
  creditTakenFromBooks,
  type CsvRow,
  type Gstr2bDocumentType,
  Gstr2bFileError,
  Gstr2bTooLargeError,
  importsRead,
  linkOf,
  monthName,
  numberKey,
  parseGstr2b,
  type PortalDocument,
  reconcile,
  reconciliationCsv,
  summarise,
  toAmounts,
} from './gstr2b';
import { type ItcDocument, itcFromGstr2b, noTax, type Tax } from './gstr2b-itc';
import { addTax, type CurrentDocument } from './gstr3b-reclaims';

type Db = PrismaService | Prisma.TransactionClient;
type UploadFile = { originalname: string; buffer: Buffer };

/** A 2B this large is refused rather than reconciled slowly. */
const MAX_DOCUMENTS = 20_000;
/**
 * The most an upload's files may hold together: 20,000 documents come to well under 20 MB of the portal's JSON, so
 * anything past this is refused before it is read.
 */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** `matchedBy` of a document a person unlinked from its automatic match: matching by number leaves it alone. */
const UNLINKED = 'UNLINKED';
/** What a document says, for carrying an acceptance over only to the same document saying the same thing. */
const said = (d: { taxable: Prisma.Decimal.Value; igst: Prisma.Decimal.Value; cgst: Prisma.Decimal.Value; sgst: Prisma.Decimal.Value; cess: Prisma.Decimal.Value; reverseCharge: boolean; itcAvailable: boolean }) =>
  [d.taxable, d.igst, d.cgst, d.sgst, d.cess].map((v) => new Prisma.Decimal(v).toFixed(2)).join('|') + `|${d.reverseCharge}|${d.itcAvailable}`;
const NO_ACCEPTANCE = { acceptedNote: null, acceptedById: null, acceptedAt: null } as const;
/** Bills and returns up to a year before the month are matched (suppliers report late), and two months after it. */
const LOOKBACK_MONTHS = 12;
/** An amendment's original is looked for this far back: an amendment may be made up to the November after the financial year. */
const AMENDMENT_MONTHS = 20;
const LOOKAHEAD_DAYS = 62;
const LIVE_BILL = { notIn: [SupplierBillStatus.VOID, SupplierBillStatus.DRAFT] };
const LIVE_RETURN = [ReturnStatus.POSTED, ReturnStatus.ACKNOWLEDGED, ReturnStatus.DONE];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const month = (d: Date) => iso(d).slice(0, 7);
const gstinOf = (taxId: string | null | undefined) => {
  const g = taxId?.trim().toUpperCase() ?? '';
  return isValidGstin(g) ? g : null;
};
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
const TYPE_LABEL: Record<Gstr2bDocumentType, string> = { INVOICE: 'Invoice', DEBIT_NOTE: 'Debit note', CREDIT_NOTE: 'Credit note', BILL_OF_ENTRY: 'Bill of entry' };
/** What tells a document apart in an upload besides its number: a bill of entry's port, else its supplier's GSTIN. */
const partyOf = (d: { documentType: string; supplierGstin: string | null; portCode?: string | null }) => (d.documentType === 'BILL_OF_ENTRY' ? (d.portCode ?? '') : (d.supplierGstin ?? ''));

type StoredDocument = Prisma.Gstr2bDocumentGetPayload<object>;
type Books = { books: BookDocument[]; voided: Map<string, string>; window: { from: string; to: string } };

/**
 * GSTR-2B reconciliation (accounting roadmap 2, slice 9.1). The GSTR-2B JSON downloaded from the GST portal is
 * uploaded per GSTIN and month; each supplier invoice and note in it is matched to the bill or supplier return it
 * was booked as (automatically by number, or by hand), and each bill with GST missing from it is listed. Reading needs
 * compliance:report; uploading, matching and accepting need compliance:write. Nothing here posts to the ledger.
 */
@Injectable()
export class Gstr2bService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The 2Bs uploaded, newest month first, with how far each is matched. */
  async list(companyId: string) {
    const imports = await this.prisma.gstr2bImport.findMany({
      where: { companyId },
      orderBy: [{ period: 'desc' }, { gstin: 'asc' }],
      select: { id: true, gstin: true, period: true, generatedOn: true, documentCount: true, fileNames: true, createdAt: true, updatedAt: true },
    });
    const linked = imports.length
      ? await this.prisma.gstr2bDocument.groupBy({ by: ['importId'], where: { companyId, importId: { in: imports.map((i) => i.id) }, OR: [{ supplierBillId: { not: null } }, { supplierReturnId: { not: null } }, { billOfEntryId: { not: null } }] }, _count: { _all: true } })
      : [];
    const linkedBy = new Map(linked.map((l) => [l.importId, l._count._all]));
    return imports.map((i) => ({
      id: i.id,
      gstin: i.gstin,
      period: month(i.period),
      generatedOn: i.generatedOn ? iso(i.generatedOn) : null,
      documentCount: i.documentCount,
      linkedCount: linkedBy.get(i.id) ?? 0,
      fileNames: i.fileNames,
      uploadedAt: i.updatedAt.toISOString(),
    }));
  }

  /**
   * Reads the uploaded GSTR-2B file(s) and stores its documents, then matches them by number. A month already uploaded
   * for the GSTIN is only replaced when asked; links and acceptances made by hand carry over to the same documents.
   */
  async upload(user: RequestUser, companyId: string, files: UploadFile[], replace: boolean) {
    const bytes = files.reduce((n, f) => n + f.buffer.length, 0);
    if (bytes > MAX_UPLOAD_BYTES) {
      throw new BadRequestException({ code: 'GSTR2B_TOO_LARGE', message: `These files hold ${Math.ceil(bytes / 1024 / 1024)} MB; a GSTR-2B that can be reconciled here (up to ${MAX_DOCUMENTS.toLocaleString('en-IN')} documents) is well under ${MAX_UPLOAD_BYTES / 1024 / 1024} MB` });
    }
    let parsed;
    try {
      // One file's text at a time, and no further than one document past what can be reconciled.
      parsed = parseGstr2b(files.map((f) => ({ name: f.originalname, content: () => f.buffer.toString('utf8') })), MAX_DOCUMENTS);
    } catch (error) {
      if (error instanceof Gstr2bTooLargeError) throw new BadRequestException({ code: 'GSTR2B_TOO_LARGE', message: error.message });
      if (error instanceof Gstr2bFileError) throw new BadRequestException({ code: 'GSTR2B_UNREADABLE', message: error.message });
      throw error;
    }
    const own = await this.companyGstins(companyId);
    if (!own.includes(parsed.gstin)) {
      throw new BadRequestException({
        code: 'GSTR2B_OTHER_GSTIN',
        message: own.length ? `This GSTR-2B is for ${parsed.gstin}, which is not one of your GSTINs (${own.join(', ')})` : `This GSTR-2B is for ${parsed.gstin}, but none of your shops has a GSTIN yet. Add it under GST setup first`,
      });
    }
    const period = new Date(`${parsed.period}-01T00:00:00.000Z`);
    const fileHash = createHash('sha256');
    for (const f of files) fileHash.update(f.buffer);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // One upload of a GSTIN's month at a time: a second replace waits, then sees what the first stored.
          await this.lockMonth(tx, companyId, parsed.gstin, parsed.period);
          const existing = await tx.gstr2bImport.findUnique({ where: { companyId_gstin_period: { companyId, gstin: parsed.gstin, period } }, select: { id: true } });
          if (existing && !replace) {
            throw new ConflictException({ code: 'GSTR2B_EXISTS', message: `The GSTR-2B for ${monthName(parsed.period)} (${parsed.gstin}) is already uploaded` });
          }
          // What people did, kept for the same documents in the new upload: links made by hand, unlinks, and an
          // acceptance with the link it was given for, as long as the document still says the same; and that a document
          // was matched (its month's credit was taken), even when its link is not carried.
          const kept = new Map<string, { said: string; link: Partial<StoredDocument>; accepted: Partial<StoredDocument> | null; wasMatched: boolean; byHand: boolean }>();
          if (existing) {
            const old = await tx.gstr2bDocument.findMany({
              where: { importId: existing.id, OR: [{ matchedBy: { in: ['MANUAL', UNLINKED] } }, { acceptedAt: { not: null } }, { wasMatched: true }] },
              include: { supplierBill: { select: { status: true } }, supplierReturn: { select: { status: true } }, billOfEntry: { select: { status: true } } },
            });
            for (const d of old) {
              const byHand = d.matchedBy === 'MANUAL' || d.matchedBy === UNLINKED;
              const link = { supplierBillId: d.supplierBillId, supplierReturnId: d.supplierReturnId, billOfEntryId: d.billOfEntryId, matchedBy: d.matchedBy, matchedById: d.matchedById, matchedAt: d.matchedAt };
              // An automatic link to a bill (or return) since voided is not carried: matching links the document afresh,
              // and the acceptance given for the old link goes with it.
              const live =
                (!d.supplierBill || isLiveBill(d.supplierBill.status)) &&
                (!d.supplierReturn || LIVE_RETURN.includes(d.supplierReturn.status as (typeof LIVE_RETURN)[number])) &&
                (!d.billOfEntry || d.billOfEntry.status === BillOfEntryStatus.POSTED);
              kept.set(keyOf(d.section, d.documentType, partyOf(d), d.numberKey, iso(d.documentDate)), {
                said: said({ ...d, taxable: d.taxableValue }),
                link: byHand ? link : {},
                accepted: d.acceptedAt && (byHand || live) ? { ...link, acceptedNote: d.acceptedNote, acceptedById: d.acceptedById, acceptedAt: d.acceptedAt } : null,
                wasMatched: d.wasMatched,
                // What people did (a link or unlink by hand, an acceptance), as the upload reports it.
                byHand: byHand || d.acceptedAt !== null,
              });
            }
            await tx.gstr2bDocument.deleteMany({ where: { importId: existing.id } });
          }
          const carried = (d: (typeof parsed.documents)[number]): Partial<StoredDocument> => {
            const k = kept.get(keyOf(d.section, d.documentType, partyOf(d), d.numberKey, d.date));
            if (!k) return {};
            const done = k.accepted && k.said === said(d) ? k.accepted : k.link;
            return k.wasMatched ? { ...done, wasMatched: true } : done;
          };
          const header = {
            generatedOn: parsed.generatedOn ? new Date(`${parsed.generatedOn}T00:00:00.000Z`) : null,
            fileNames: files.map((f) => f.originalname),
            fileHash: fileHash.digest('hex'),
            documentCount: parsed.documents.length,
            skipped: parsed.skipped as Prisma.InputJsonValue,
            updatedById: user.id,
          };
          const importId = existing
            ? (await tx.gstr2bImport.update({ where: { id: existing.id }, data: header, select: { id: true } })).id
            : (await tx.gstr2bImport.create({ data: { companyId, gstin: parsed.gstin, period, ...header, createdById: user.id }, select: { id: true } })).id;

          const rows = parsed.documents.map((d) => ({
            id: randomUUID(),
            companyId,
            importId,
            section: d.section,
            documentType: d.documentType,
            supplierGstin: d.supplierGstin,
            supplierName: d.supplierName,
            number: d.number,
            numberKey: d.numberKey,
            originalNumber: d.originalNumber,
            documentDate: new Date(`${d.date}T00:00:00.000Z`),
            placeOfSupply: d.placeOfSupply,
            reverseCharge: d.reverseCharge,
            itcAvailable: d.itcAvailable,
            itcReason: d.itcReason,
            supplierFiledOn: d.supplierFiledOn ? new Date(`${d.supplierFiledOn}T00:00:00.000Z`) : null,
            supplierPeriod: d.supplierPeriod,
            taxableValue: d.taxable,
            igst: d.igst,
            cgst: d.cgst,
            sgst: d.sgst,
            cess: d.cess,
            documentValue: d.value,
            amended: d.amended ?? false,
            portCode: d.portCode ?? null,
            ...carried(d),
          }));
          for (let i = 0; i < rows.length; i += 1000) await tx.gstr2bDocument.createMany({ data: rows.slice(i, i + 1000) });

          const matched = await this.matchOpen(tx, companyId, importId, parsed.gstin, period, user.id);
          const keptByHand = [...kept.values()].filter((k) => k.byHand).length;
          await this.audit.logTenant(
            user,
            { action: existing ? AuditAction.UPDATE : AuditAction.CREATE, entityType: 'GSTR2B_IMPORT', entityId: importId, newValues: { gstin: parsed.gstin, period: parsed.period, documents: rows.length, matched, keptByHand, files: header.fileNames } },
            tx,
          );
          return { id: importId, gstin: parsed.gstin, period: parsed.period, documents: rows.length, matched, keptByHand, skipped: parsed.skipped, replaced: Boolean(existing) };
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (error) {
      if (isUnique(error)) throw new ConflictException({ code: 'GSTR2B_EXISTS', message: `The GSTR-2B for ${monthName(parsed.period)} (${parsed.gstin}) was uploaded at the same moment. Refresh and try again` });
      throw error;
    }
  }

  /** The reconciliation: each 2B document with where it stands, the bills missing from the 2B, and the totals. */
  async reconciliation(companyId: string, id: string) {
    const { header, documents, books, rows, suggestions } = await this.load(companyId, id);
    const byBook = new Map(books.books.map((b) => [b.id, b]));
    const missing = this.missingIn2b(header, books, documents, suggestions);
    const portal = documents.map((d) => ({ ...portalOf(d), itcAvailable: d.itcAvailable }));
    const from = iso(header.period);
    const to = iso(endOfMonth(header.period));
    const rowById = new Map(rows.map((r) => [r.id, r]));
    return {
      import: {
        id: header.id,
        gstin: header.gstin,
        period: month(header.period),
        generatedOn: header.generatedOn ? iso(header.generatedOn) : null,
        fileNames: header.fileNames,
        documentCount: header.documentCount,
        skipped: header.skipped as Record<string, number>,
        uploadedAt: header.updatedAt.toISOString(),
      },
      window: books.window,
      summary: { ...summarise(portal, rows, missing.length), booksTax: booksTax(books.books, from, to) },
      documents: documents.map((d) => {
        const row = rowById.get(d.id)!;
        const book = row.bookId ? byBook.get(row.bookId) : undefined;
        return {
          id: d.id,
          section: d.section,
          documentType: d.documentType,
          supplierGstin: d.supplierGstin,
          supplierName: d.supplierName,
          number: d.number,
          originalNumber: d.originalNumber,
          amended: d.amended,
          portCode: d.portCode,
          date: iso(d.documentDate),
          placeOfSupply: d.placeOfSupply,
          reverseCharge: d.reverseCharge,
          itcAvailable: d.itcAvailable,
          itcReason: d.itcReason,
          supplierFiledOn: d.supplierFiledOn ? iso(d.supplierFiledOn) : null,
          supplierPeriod: d.supplierPeriod,
          taxable: d.taxableValue.toFixed(2),
          igst: d.igst.toFixed(2),
          cgst: d.cgst.toFixed(2),
          sgst: d.sgst.toFixed(2),
          cess: d.cess.toFixed(2),
          value: d.documentValue.toFixed(2),
          status: row.status,
          accepted: row.accepted,
          acceptedNote: row.accepted ? d.acceptedNote : null,
          matchedBy: row.status === 'MATCHED' || row.status === 'MISMATCH' ? d.matchedBy : null,
          book: book ? bookOut(book) : null,
          differences: row.differences,
          note: row.note,
        };
      }),
      missingIn2b: missing.map((b) => ({ ...bookOut(b), earlier: b.date < from })),
    };
  }

  /** The reconciliation as CSV. */
  async reconciliationCsv(companyId: string, id: string) {
    const r = await this.reconciliation(companyId, id);
    const rows: CsvRow[] = [
      ...r.documents.map((d) => ({
        status: d.status,
        accepted: d.accepted,
        documentType: TYPE_LABEL[d.documentType],
        supplierGstin: d.supplierGstin,
        supplierName: d.documentType === 'BILL_OF_ENTRY' ? [d.supplierName, `port ${d.portCode}`].filter(Boolean).join(', ') : d.supplierName,
        number: d.number,
        date: d.date,
        taxable: d.taxable,
        igst: d.igst,
        cgst: d.cgst,
        sgst: d.sgst,
        cess: d.cess,
        itcAvailable: d.itcAvailable,
        bookNumber: d.book?.number ?? null,
        differences: d.differences,
        note: d.note ?? d.acceptedNote,
      })),
      ...r.missingIn2b.map((b) => ({
        status: 'MISSING_IN_2B' as const,
        accepted: false,
        documentType: b.kind === 'BILL' ? 'Bill' : b.kind === 'BILL_OF_ENTRY' ? 'Bill of entry' : 'Return to supplier',
        supplierGstin: b.supplierGstin,
        supplierName: b.kind === 'BILL_OF_ENTRY' ? `${b.supplierName}, port ${b.portCode}` : b.supplierName,
        number: b.supplierNumber,
        date: b.date,
        taxable: b.taxable,
        igst: b.igst,
        cgst: b.cgst,
        sgst: b.sgst,
        cess: b.cess,
        itcAvailable: null,
        bookNumber: b.number,
        differences: [],
        note: b.earlier ? 'From an earlier month' : null,
      })),
    ];
    return { filename: `gstr2b-reconciliation-${r.import.gstin}-${r.import.period}.csv`, content: reconciliationCsv(rows) };
  }

  /**
   * Bills (or supplier returns, for a credit note) that the 2B document could be linked to: the same supplier GSTIN,
   * live and not matched to another 2B document, nearest in date first. For a bill of entry, the GSTIN's posted bills
   * of entry at the same port.
   */
  async candidates(companyId: string, id: string, documentId: string) {
    const header = await this.header(companyId, id);
    const doc = await this.document(companyId, id, documentId);
    const shopIds = await this.shopIds(companyId, header.gstin);
    const kind = bookKindFor(doc.documentType);
    const near = (d: string) => Math.abs(Date.parse(`${d}T00:00:00Z`) - doc.documentDate.getTime());
    let found: BookDocument[];
    if (kind === 'BILL_OF_ENTRY') {
      const entries = await this.prisma.billOfEntry.findMany({
        where: { companyId, gstin: header.gstin, status: BillOfEntryStatus.POSTED, gstr2bDocument: null, portCode: doc.portCode ?? '' },
        select: billOfEntrySelect,
        orderBy: { date: 'desc' },
        take: 200,
      });
      found = entries.map((e) => billOfEntryOf(e, null));
    } else if (kind === 'BILL') {
      const bills = await this.prisma.supplierBillHeader.findMany({
        where: { shopId: { in: shopIds }, status: LIVE_BILL, isOpening: false, gstr2bDocument: null, supplier: { taxId: { contains: doc.supplierGstin ?? '', mode: 'insensitive' } } },
        select: billSelect,
        orderBy: { billDate: 'desc' },
        take: 200,
      });
      found = bills.map((b) => billOf(b, null)).filter((b) => b.supplierGstin === doc.supplierGstin);
    } else {
      const returns = await this.prisma.supplierReturn.findMany({
        where: { shopId: { in: shopIds }, status: { in: LIVE_RETURN }, gstr2bDocument: null, supplier: { taxId: { contains: doc.supplierGstin ?? '', mode: 'insensitive' } } },
        select: returnSelect,
        orderBy: { returnDate: 'desc' },
        take: 200,
      });
      found = returns.map((r) => returnOf(r, null)).filter((r) => r.supplierGstin === doc.supplierGstin);
    }
    const portal = { ...toAmounts({ taxable: doc.taxableValue, igst: doc.igst, cgst: doc.cgst, sgst: doc.sgst, cess: doc.cess }), date: iso(doc.documentDate), reverseCharge: doc.reverseCharge };
    return found
      .sort((a, b) => near(a.date) - near(b.date))
      .slice(0, 50)
      .map((b) => ({ ...bookOut(b), differences: compareDocuments(portal, b) }));
  }

  /** Matches again by number: links to voided documents are dropped, then documents left unlinked are matched. */
  async rematch(user: RequestUser, companyId: string, id: string) {
    const header = await this.header(companyId, id);
    return this.prisma.$transaction(
      async (tx) => {
        await this.lockMonth(tx, companyId, header.gstin, month(header.period));
        const linked = await tx.gstr2bDocument.findMany({
          where: { importId: id, OR: [{ supplierBillId: { not: null } }, { supplierReturnId: { not: null } }, { billOfEntryId: { not: null } }] },
          select: { id: true, supplierBill: { select: { status: true } }, supplierReturn: { select: { status: true } }, billOfEntry: { select: { status: true } } },
        });
        const stale = linked.filter(
          (d) =>
            (d.supplierBill && !isLiveBill(d.supplierBill.status)) ||
            (d.supplierReturn && !LIVE_RETURN.includes(d.supplierReturn.status as (typeof LIVE_RETURN)[number])) ||
            (d.billOfEntry && d.billOfEntry.status !== BillOfEntryStatus.POSTED),
        );
        if (stale.length) {
          // An acceptance was given for the link: it goes with it.
          await tx.gstr2bDocument.updateMany({ where: { id: { in: stale.map((d) => d.id) } }, data: { supplierBillId: null, supplierReturnId: null, billOfEntryId: null, matchedBy: null, matchedById: null, matchedAt: null, ...NO_ACCEPTANCE } });
        }
        const matched = await this.matchOpen(tx, companyId, id, header.gstin, header.period, user.id);
        await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GSTR2B_IMPORT', entityId: id, newValues: { rematched: matched, droppedVoided: stale.length } }, tx);
        return { matched, droppedVoided: stale.length };
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  }

  /**
   * Links a 2B document to a bill (an invoice or debit note), a supplier return (a credit note) or a bill of entry (a
   * bill of entry from the 2B's import section) by hand.
   */
  async link(user: RequestUser, companyId: string, id: string, documentId: string, target: { supplierBillId?: string; supplierReturnId?: string; billOfEntryId?: string }) {
    const header = await this.header(companyId, id);
    const doc = await this.document(companyId, id, documentId);
    const kind = bookKindFor(doc.documentType);
    if ([target.supplierBillId, target.supplierReturnId, target.billOfEntryId].filter(Boolean).length !== 1) throw new BadRequestException('Give one bill, supplier return or bill of entry to link');
    if (kind === 'BILL_OF_ENTRY' && !target.billOfEntryId) throw new BadRequestException('A bill of entry in the GSTR-2B is matched to a bill of entry in the books: choose one');
    if (kind === 'BILL' && !target.supplierBillId) throw new BadRequestException(`A supplier's ${TYPE_LABEL[doc.documentType].toLowerCase()} is booked as a bill: choose a bill`);
    if (kind === 'RETURN' && !target.supplierReturnId) throw new BadRequestException("A supplier's credit note is booked as a return to the supplier: choose a return");
    const shopIds = await this.shopIds(companyId, header.gstin);

    let book: BookDocument;
    let linkedTo: { importId: string; period: Date } | null;
    if (target.billOfEntryId) {
      const entry = await this.prisma.billOfEntry.findFirst({
        where: { id: target.billOfEntryId, companyId, gstin: header.gstin },
        select: { ...billOfEntrySelect, gstr2bDocument: { select: { id: true, importId: true, import: { select: { period: true } } } } },
      });
      if (!entry) throw new NotFoundException(`Bill of entry not found under ${header.gstin}`);
      if (entry.status !== BillOfEntryStatus.POSTED) throw new BadRequestException(`Bill of entry ${entry.number} is void: only a posted one can be matched`);
      book = billOfEntryOf(entry, null);
      linkedTo = entry.gstr2bDocument && entry.gstr2bDocument.id !== doc.id ? { importId: entry.gstr2bDocument.importId, period: entry.gstr2bDocument.import.period } : null;
    } else if (target.supplierBillId) {
      const bill = await this.prisma.supplierBillHeader.findFirst({ where: { id: target.supplierBillId, shopId: { in: shopIds } }, select: { ...billSelect, status: true, gstr2bDocument: { select: { id: true, importId: true, import: { select: { period: true } } } } } });
      if (!bill) throw new NotFoundException(`Bill not found among the shops under ${header.gstin}`);
      if (!isLiveBill(bill.status)) throw new BadRequestException(`${bill.billNumber} is ${bill.status.toLowerCase()}: only a live bill can be matched`);
      if (bill.isOpening) throw new BadRequestException(`${bill.billNumber} was taken on from a previous system and carries no GST to match`);
      book = billOf(bill, null);
      linkedTo = bill.gstr2bDocument && bill.gstr2bDocument.id !== doc.id ? { importId: bill.gstr2bDocument.importId, period: bill.gstr2bDocument.import.period } : null;
    } else {
      const ret = await this.prisma.supplierReturn.findFirst({ where: { id: target.supplierReturnId, shopId: { in: shopIds } }, select: { ...returnSelect, gstr2bDocument: { select: { id: true, importId: true, import: { select: { period: true } } } } } });
      if (!ret) throw new NotFoundException(`Supplier return not found among the shops under ${header.gstin}`);
      if (!LIVE_RETURN.includes(ret.status as (typeof LIVE_RETURN)[number])) throw new BadRequestException(`${ret.returnNumber} is not posted: only a posted return can be matched`);
      book = returnOf(ret, null);
      linkedTo = ret.gstr2bDocument && ret.gstr2bDocument.id !== doc.id ? { importId: ret.gstr2bDocument.importId, period: ret.gstr2bDocument.import.period } : null;
    }
    if (book.kind === 'BILL_OF_ENTRY') {
      if ((book.portCode ?? null) !== (doc.portCode ?? null)) throw new BadRequestException(`Bill of entry ${book.number} is at port ${book.portCode}, not ${doc.portCode}`);
    } else if (book.supplierGstin !== doc.supplierGstin) {
      throw new BadRequestException(`${book.number} is from ${book.supplierName} (${book.supplierGstin ?? 'no GSTIN'}), not from ${doc.supplierGstin}`);
    }
    if (linkedTo) throw new ConflictException(`${book.number} is already matched to a document in the GSTR-2B for ${monthName(month(linkedTo.period))}. Unlink it there first`);

    try {
      await this.prisma.gstr2bDocument.update({
        where: { id: doc.id },
        data: {
          supplierBillId: target.supplierBillId ?? null,
          supplierReturnId: target.supplierReturnId ?? null,
          billOfEntryId: target.billOfEntryId ?? null,
          matchedBy: 'MANUAL',
          matchedById: user.id,
          matchedAt: new Date(),
          wasMatched: true,
          acceptedNote: null,
          acceptedById: null,
          acceptedAt: null,
        },
      });
    } catch (error) {
      if (isUnique(error)) throw new ConflictException(`${book.number} was matched to another document at the same moment. Refresh and try again`);
      throw error;
    }
    const differences = compareDocuments({ ...toAmounts({ taxable: doc.taxableValue, igst: doc.igst, cgst: doc.cgst, sgst: doc.sgst, cess: doc.cess }), date: iso(doc.documentDate), reverseCharge: doc.reverseCharge }, book);
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GSTR2B_DOCUMENT', entityId: doc.id, newValues: { linked: book.number, document: `${partyOf(doc)} ${doc.number}`, differences: differences.length } });
    return { id: doc.id, status: differences.length ? 'MISMATCH' : 'MATCHED', book: bookOut(book), differences };
  }

  /**
   * Removes a 2B document's link (and any acceptance of a difference). It stays unlinked: matching again, or uploading
   * the month again, does not link it by number until someone links it by hand.
   */
  async unlink(user: RequestUser, companyId: string, id: string, documentId: string) {
    const doc = await this.document(companyId, id, documentId);
    if (!linkOf(doc)) throw new BadRequestException('It is not linked to anything');
    await this.prisma.gstr2bDocument.update({ where: { id: doc.id }, data: { supplierBillId: null, supplierReturnId: null, billOfEntryId: null, matchedBy: UNLINKED, matchedById: user.id, matchedAt: new Date(), wasMatched: false, ...NO_ACCEPTANCE } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GSTR2B_DOCUMENT', entityId: doc.id, newValues: { unlinked: true, document: `${partyOf(doc)} ${doc.number}` } });
    return { id: doc.id };
  }

  /**
   * Accepts a mismatch, or a document not in the books, as it stands, with why ("supplier rounded the tax", "not our
   * purchase, supplier asked to amend"). A matched document has nothing to accept; a suggestion is confirmed by linking.
   */
  async accept(user: RequestUser, companyId: string, id: string, documentId: string, note: string) {
    const { rows } = await this.load(companyId, id);
    const row = rows.find((r) => r.id === documentId);
    if (!row) throw new NotFoundException('Document not found in this GSTR-2B');
    if (row.status === 'MATCHED') throw new BadRequestException('It matches the books: there is nothing to accept');
    if (row.status === 'SUGGESTED') throw new BadRequestException('A likely bill was found for it: link it, or link another, instead of accepting');
    await this.prisma.gstr2bDocument.update({ where: { id: documentId }, data: { acceptedNote: note.trim(), acceptedById: user.id, acceptedAt: new Date() } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GSTR2B_DOCUMENT', entityId: documentId, newValues: { accepted: row.status, note: note.trim() } });
    return { id: documentId, status: row.status, accepted: true };
  }

  async unaccept(user: RequestUser, companyId: string, id: string, documentId: string) {
    const doc = await this.document(companyId, id, documentId);
    if (!doc.acceptedAt) throw new BadRequestException('It is not accepted');
    await this.prisma.gstr2bDocument.update({ where: { id: doc.id }, data: { acceptedNote: null, acceptedById: null, acceptedAt: null } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GSTR2B_DOCUMENT', entityId: doc.id, newValues: { accepted: false } });
    return { id: doc.id, accepted: false };
  }

  /**
   * GSTR-3B table 4 from the GSTIN's GSTR-2B for the month (slice 9.2), or null when none is uploaded: the credit it
   * shows, what is reversed and why, and the credit in the books not yet in any GSTR-2B (held back, for information).
   * With the 2B's import section read (slice 9.4b), 4(A)(1) and the held-back credit of bills of entry are as well; a
   * 2B uploaded before leaves 4(A)(1) to the books' bills of entry.
   */
  async itcForReturn(companyId: string, gstin: string, month: string) {
    const found = await this.prisma.gstr2bImport.findUnique({ where: { companyId_gstin_period: { companyId, gstin, period: new Date(`${month}-01T00:00:00.000Z`) } }, select: { id: true } });
    if (!found) return null;
    const { header, documents, books, rows, suggestions } = await this.load(companyId, found.id);
    const byBook = new Map(books.books.map((b) => [b.id, b]));
    const rowById = new Map(rows.map((r) => [r.id, r]));
    // Months of the GSTIN with no GSTR-2B uploaded had their GSTR-3B credit from the books, as did 4(A)(1) in months
    // whose 2B's import section was not read: a bill (or bill of entry) booked in one of those months before this one
    // had its credit taken then, and is not taken again here, nor held back.
    const uploads = await this.prisma.gstr2bImport.findMany({ where: { companyId, gstin }, select: { period: true, skipped: true } });
    const months2b = new Set(uploads.map((i) => iso(i.period).slice(0, 7)));
    const monthsImportsRead = new Set(uploads.filter((i) => importsRead(i.skipped)).map((i) => iso(i.period).slice(0, 7)));
    const takenFromBooks = (book: BookDocument) => creditTakenFromBooks(book, month, months2b, monthsImportsRead);
    // Held back: bills (and bills of entry) not in any 2B yet whose credit is still to come. Reverse charge bills' is
    // taken in 4(A)(3) from the books, and those of a month filed from the books had theirs then.
    const read = importsRead(header.skipped);
    const held = this.missingIn2b(header, books, documents, suggestions).filter((b) => !b.reverseCharge && !takenFromBooks(b));
    const missing = held.filter((b) => b.kind === 'BILL');
    const missingEntries = held.filter((b) => b.kind === 'BILL_OF_ENTRY');

    // Blocked credit on the bills matched to the 2B and on those missing from it.
    const linkedBills = rows.filter((r) => (r.status === 'MATCHED' || r.status === 'MISMATCH') && r.bookId && byBook.get(r.bookId)?.kind === 'BILL').map((r) => r.bookId!);
    const blockedLines = await this.prisma.supplierBillItem.findMany({
      where: { billHeaderId: { in: [...linkedBills, ...missing.map((b) => b.id)] }, itcEligible: false },
      select: { billHeaderId: true, igstAmount: true, cgstAmount: true, sgstAmount: true, cessAmount: true },
    });
    const blockedBy = new Map<string, Tax>();
    for (const l of blockedLines) {
      const t = blockedBy.get(l.billHeaderId) ?? noTax();
      blockedBy.set(l.billHeaderId, { igst: t.igst.add(l.igstAmount), cgst: t.cgst.add(l.cgstAmount), sgst: t.sgst.add(l.sgstAmount), cess: t.cess.add(l.cessAmount) });
    }
    // And on the bills of entry matched to it and missing from it (IGST and cess only).
    const linkedEntries = rows.filter((r) => (r.status === 'MATCHED' || r.status === 'MISMATCH') && r.bookId && byBook.get(r.bookId)?.kind === 'BILL_OF_ENTRY').map((r) => r.bookId!);
    const entryIds = [...linkedEntries, ...missingEntries.map((b) => b.id)];
    const blockedEntryLines = entryIds.length
      ? await this.prisma.billOfEntryLine.findMany({ where: { billOfEntryId: { in: entryIds }, itcEligible: false }, select: { billOfEntryId: true, igst: true, cess: true } })
      : [];
    for (const l of blockedEntryLines) {
      const t = blockedBy.get(l.billOfEntryId) ?? noTax();
      blockedBy.set(l.billOfEntryId, { ...t, igst: t.igst.add(l.igst), cess: t.cess.add(l.cess) });
    }

    // An amendment's original, from the latest earlier GSTR-2B of the GSTIN that has it. A bill of entry customs amended
    // keeps its port, number and date.
    const amended = documents.filter((d) => d.originalNumber);
    const amendedEntries = documents.filter((d) => d.documentType === 'BILL_OF_ENTRY' && d.amended);
    const originals = amended.length || amendedEntries.length
      ? await this.prisma.gstr2bDocument.findMany({
          // Within the time an amendment may be made (up to the November after the financial year): numbers start again
          // each year, so an older document with the same number is not the original.
          where: {
            companyId,
            import: { gstin, period: { lt: header.period, gte: new Date(Date.UTC(header.period.getUTCFullYear(), header.period.getUTCMonth() - AMENDMENT_MONTHS, 1)) } },
            OR: [
              ...amended.map((d) => ({ supplierGstin: d.supplierGstin, documentType: d.documentType, numberKey: numberKey(d.originalNumber) })),
              ...amendedEntries.map((d) => ({ documentType: d.documentType, portCode: d.portCode, numberKey: d.numberKey, documentDate: d.documentDate })),
            ],
          },
          orderBy: { import: { period: 'desc' } },
          select: {
            supplierGstin: true,
            documentType: true,
            numberKey: true,
            igst: true,
            cgst: true,
            sgst: true,
            cess: true,
            itcAvailable: true,
            reverseCharge: true,
            portCode: true,
            documentDate: true,
            originalNumber: true,
            amended: true,
            wasMatched: true,
            import: { select: { period: true } },
          },
        })
      : [];
    type OriginalRow = (typeof originals)[number];
    type Amends = Pick<StoredDocument, 'documentType' | 'supplierGstin' | 'originalNumber' | 'amended' | 'portCode' | 'numberKey' | 'documentDate'>;
    // The latest earlier document (before the month given) an amendment amends: for a bill of entry, the one with its
    // port, number and date; for an invoice or note, the original number's from the same supplier.
    const originalAmong = (d: Amends, before?: Date): OriginalRow | undefined => {
      const earlier = (x: OriginalRow) => !before || x.import.period < before;
      if (d.documentType === 'BILL_OF_ENTRY') {
        return d.amended
          ? originals.find((x) => earlier(x) && x.documentType === d.documentType && x.portCode === d.portCode && x.numberKey === d.numberKey && x.documentDate.getTime() === d.documentDate.getTime())
          : undefined;
      }
      return d.originalNumber ? originals.find((x) => earlier(x) && x.supplierGstin === d.supplierGstin && x.documentType === d.documentType && x.numberKey === numberKey(d.originalNumber)) : undefined;
    };
    const originalRow = (d: StoredDocument) => originalAmong(d);
    const originalOf = (d: StoredDocument): Tax | null => {
      const o = originalRow(d);
      return o ? { igst: o.igst, cgst: o.cgst, sgst: o.sgst, cess: o.cess } : null;
    };
    // Whether an earlier document's credit was taken in its month (with credit available, not under reverse charge):
    // it was matched there, even if its bill or bill of entry was voided since (a bill of entry is amended by voiding it
    // and recording it again); or it is itself an amendment of one whose credit was, so its change was taken then. A
    // second amendment of a bill of entry amends the first, which its book bill of entry is not matched to.
    const takenIn = (o: OriginalRow, depth = 0): boolean => {
      if (!o.itcAvailable || o.reverseCharge) return false;
      if (o.wasMatched) return true;
      if (depth >= AMENDMENT_MONTHS) return false;
      const before = originalAmong(o, o.import.period);
      return before ? takenIn(before, depth + 1) : false;
    };
    // The original's credit was taken: the amendment counts its change. Otherwise it stands on its own.
    const originalTaken = (d: StoredDocument): boolean => {
      const o = originalRow(d);
      return o ? takenIn(o) : false;
    };

    const items: ItcDocument[] = documents.map((d) => {
      const row = rowById.get(d.id)!;
      const book = row.bookId && (row.status === 'MATCHED' || row.status === 'MISMATCH') ? byBook.get(row.bookId) : undefined;
      const entry = d.documentType === 'BILL_OF_ENTRY';
      return {
        label: entry ? `bill of entry ${d.number} (${d.portCode})` : `${d.number} (${d.supplierGstin})`,
        key: documentKey(d),
        documentType: d.documentType,
        ...(entry ? { kind: 'IMPORT' as const } : {}),
        amended: Boolean(d.originalNumber) || d.section === 'b2ba' || d.section === 'cdnra' || d.amended,
        reverseCharge: d.reverseCharge,
        itcAvailable: d.itcAvailable,
        status: row.status,
        accepted: row.accepted,
        tax: { igst: d.igst, cgst: d.cgst, sgst: d.sgst, cess: d.cess },
        original: originalOf(d),
        originalTaken: originalTaken(d),
        books: book ? { igst: book.igst, cgst: book.cgst, sgst: book.sgst, cess: book.cess } : null,
        booksReverseCharge: book ? book.reverseCharge : null,
        takenFromBooks: book ? takenFromBooks(book) : false,
        blocked: book?.kind === 'BILL' || book?.kind === 'BILL_OF_ENTRY' ? (blockedBy.get(book.id) ?? null) : null,
      };
    });
    const computed = itcFromGstr2b(items);
    // Each document as it stands today, for taking back in a later month what this month reversed (slice 9.7).
    const current = new Map<string, CurrentDocument>();
    for (const d of documents) {
      const row = rowById.get(d.id)!;
      const book = row.bookId && (row.status === 'MATCHED' || row.status === 'MISMATCH') ? byBook.get(row.bookId) : undefined;
      current.set(documentKey(d), { reversed: noTax(), bookMonth: book ? (book.bookedOn ?? book.date).slice(0, 7) : null });
    }
    for (const r of computed.reversals) {
      const doc = current.get(r.key);
      if (doc) doc.reversed = addTax(doc.reversed, r.tax);
    }
    // A 2B uploaded before its import section was read leaves 4(A)(1) to the books' bills of entry.
    const itc = { ...computed, importGoods: read ? computed.importGoods : undefined, importBlocked: read ? computed.importBlocked : undefined };
    let heldBack = noTax();
    for (const b of missing) {
      const blocked = blockedBy.get(b.id) ?? noTax();
      heldBack = { igst: heldBack.igst.add(b.igst).sub(blocked.igst), cgst: heldBack.cgst.add(b.cgst).sub(blocked.cgst), sgst: heldBack.sgst.add(b.sgst).sub(blocked.sgst), cess: heldBack.cess.add(b.cess).sub(blocked.cess) };
    }
    let heldBackImports = noTax();
    for (const b of missingEntries) {
      const blocked = blockedBy.get(b.id) ?? noTax();
      heldBackImports = { ...heldBackImports, igst: heldBackImports.igst.add(b.igst).sub(blocked.igst), cess: heldBackImports.cess.add(b.cess).sub(blocked.cess) };
    }
    return {
      import: { id: header.id, period: month, generatedOn: header.generatedOn ? iso(header.generatedOn) : null, uploadedAt: header.updatedAt.toISOString() },
      itc,
      heldBack,
      heldBackBills: missing.length,
      /** Bills of entry not in any 2B yet (9.4b), and their credit. */
      heldBackImports,
      heldBackBillsOfEntry: missingEntries.length,
      /** Whether the 2B's import section was read; uploaded before slice 9.4b, it was only counted. */
      importsRead: read,
      /** Each document by its key (slice 9.7): what it reverses under 4(B)(2) that may be taken back, and its bill's month. */
      documents: current,
    };
  }

  /**
   * Bills booked in the month (YYYY-MM) under the GSTIN that are matched to an earlier month's GSTR-2B: their credit was
   * taken there, so a GSTR-3B for this month from the books counts it a second time.
   */
  async billsTakenEarlier(companyId: string, gstin: string, month: string): Promise<number> {
    const start = new Date(`${month}-01T00:00:00.000Z`);
    const shopIds = await this.shopIds(companyId, gstin);
    const earlier = { companyId, import: { gstin, period: { lt: start } } };
    const [bills, entries] = await Promise.all([
      this.prisma.gstr2bDocument.count({ where: { ...earlier, supplierBill: { shopId: { in: shopIds }, billDate: { gte: start, lte: endOfMonth(start) } } } }),
      // Bills of entry (9.4b) too.
      this.prisma.gstr2bDocument.count({ where: { ...earlier, billOfEntry: { gstin, date: { gte: start, lte: endOfMonth(start) } } } }),
    ]);
    return bills + entries;
  }

  /** Removes an uploaded 2B and its links. The bills are untouched. */
  async remove(user: RequestUser, companyId: string, id: string) {
    const header = await this.header(companyId, id);
    await this.prisma.gstr2bImport.delete({ where: { id: header.id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'GSTR2B_IMPORT', entityId: header.id, oldValues: { gstin: header.gstin, period: month(header.period), documents: header.documentCount } });
    return { id: header.id };
  }

  // ------------------------------------------------------------------------------------------------- loading

  /** Holds the GSTIN's month for the rest of the transaction: uploads and matching of one month never interleave. */
  private async lockMonth(tx: Prisma.TransactionClient, companyId: string, gstin: string, period: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`gstr2b:${companyId}:${gstin}:${period}`}, 0))`;
  }

  private async header(companyId: string, id: string) {
    const header = await this.prisma.gstr2bImport.findFirst({ where: { id, companyId } });
    if (!header) throw new NotFoundException('GSTR-2B not found');
    return header;
  }

  private async document(companyId: string, importId: string, documentId: string) {
    const doc = await this.prisma.gstr2bDocument.findFirst({ where: { id: documentId, importId, companyId } });
    if (!doc) throw new NotFoundException('Document not found in this GSTR-2B');
    return doc;
  }

  /** The import, its documents, the books in its window, and where each document stands. */
  private async load(companyId: string, id: string) {
    const header = await this.header(companyId, id);
    const documents = await this.prisma.gstr2bDocument.findMany({ where: { importId: id }, orderBy: [{ supplierGstin: 'asc' }, { documentDate: 'asc' }, { numberKey: 'asc' }] });
    const books = await this.books(this.prisma, companyId, id, header.gstin, header.period, documents);
    const { rows, suggestions } = reconcile(documents.map(portalOf), books.books, books.voided);
    return { header, documents, books, rows, suggestions };
  }

  /** The company's GSTINs: its registrations', and the GSTINs on shops without one. */
  private async companyGstins(companyId: string): Promise<string[]> {
    const [registrations, shops] = await Promise.all([
      this.prisma.gstRegistration.findMany({ where: { companyId, isActive: true }, select: { gstin: true } }),
      this.prisma.shop.findMany({ where: { companyId, gstRegistrationId: null }, select: { taxId: true } }),
    ]);
    return [...new Set([...registrations.map((r) => r.gstin.toUpperCase()), ...shops.map((s) => gstinOf(s.taxId)).filter((g): g is string => Boolean(g))])].sort();
  }

  /** The shops that buy under the GSTIN: those on its registration, and those without one whose GSTIN it is. */
  private async shopIds(companyId: string, gstin: string, db: Db = this.prisma): Promise<string[]> {
    const shops = await db.shop.findMany({ where: { companyId }, select: { id: true, taxId: true, gstRegistrationId: true, gstRegistration: { select: { gstin: true } } } });
    return shops.filter((s) => (s.gstRegistrationId ? s.gstRegistration?.gstin.toUpperCase() === gstin : gstinOf(s.taxId) === gstin)).map((s) => s.id);
  }

  /**
   * The live bills and supplier returns of the GSTIN's shops dated from a year before the month to two months after
   * it, and the GSTIN's posted bills of entry over the same dates (slice 9.4b); and any older ones its documents are
   * linked to; with the month each is matched in, when another 2B's.
   */
  private async books(
    db: Db,
    companyId: string,
    importId: string,
    gstin: string,
    period: Date,
    documents: { supplierBillId: string | null; supplierReturnId: string | null; billOfEntryId: string | null }[],
  ): Promise<Books> {
    const shopIds = await this.shopIds(companyId, gstin, db);
    const from = new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() - LOOKBACK_MONTHS, 1));
    const to = new Date(endOfMonth(period).getTime() + LOOKAHEAD_DAYS * 86_400_000);
    const billIds = documents.map((d) => d.supplierBillId).filter((x): x is string => Boolean(x));
    const returnIds = documents.map((d) => d.supplierReturnId).filter((x): x is string => Boolean(x));
    const entryIds = documents.map((d) => d.billOfEntryId).filter((x): x is string => Boolean(x));
    const linkSelect = { gstr2bDocument: { select: { importId: true, import: { select: { period: true } } } } } as const;
    // Linked ones always, whatever their date or number; the window's, newest first, up to the cap.
    const [linkedBills, windowBills, linkedReturns, windowReturns, linkedEntries, windowEntries] = await Promise.all([
      billIds.length ? db.supplierBillHeader.findMany({ where: { id: { in: billIds } }, select: { ...billSelect, status: true, ...linkSelect } }) : [],
      db.supplierBillHeader.findMany({
        where: { shopId: { in: shopIds }, status: LIVE_BILL, isOpening: false, billDate: { gte: from, lte: to } },
        select: { ...billSelect, status: true, ...linkSelect },
        orderBy: [{ billDate: 'desc' }, { id: 'asc' }],
        take: MAX_DOCUMENTS,
      }),
      returnIds.length ? db.supplierReturn.findMany({ where: { id: { in: returnIds } }, select: { ...returnSelect, ...linkSelect } }) : [],
      db.supplierReturn.findMany({
        where: { shopId: { in: shopIds }, status: { in: LIVE_RETURN }, returnDate: { gte: from, lte: to } },
        select: { ...returnSelect, ...linkSelect },
        orderBy: [{ returnDate: 'desc' }, { id: 'asc' }],
        take: MAX_DOCUMENTS,
      }),
      entryIds.length ? db.billOfEntry.findMany({ where: { id: { in: entryIds } }, select: { ...billOfEntrySelect, ...linkSelect } }) : [],
      db.billOfEntry.findMany({
        where: { companyId, gstin, status: BillOfEntryStatus.POSTED, date: { gte: from, lte: to } },
        select: { ...billOfEntrySelect, ...linkSelect },
        orderBy: [{ date: 'desc' }, { id: 'asc' }],
        take: MAX_DOCUMENTS,
      }),
    ]);
    const unique = <T extends { id: string }>(rows: T[]) => [...new Map(rows.map((r) => [r.id, r])).values()];
    const bills = unique([...linkedBills, ...windowBills]);
    const returns = unique([...linkedReturns, ...windowReturns]);
    const entries = unique([...linkedEntries, ...windowEntries]);
    const elsewhere = (link: { importId: string; import: { period: Date } } | null) => (link && link.importId !== importId ? month(link.import.period) : null);
    const voided = new Map<string, string>();
    const books: BookDocument[] = [];
    for (const b of bills) {
      if (!isLiveBill(b.status) || b.isOpening) voided.set(b.id, b.billNumber);
      else books.push(billOf(b, elsewhere(b.gstr2bDocument)));
    }
    for (const r of returns) {
      if (!LIVE_RETURN.includes(r.status as (typeof LIVE_RETURN)[number])) voided.set(r.id, r.returnNumber);
      else books.push(returnOf(r, elsewhere(r.gstr2bDocument)));
    }
    for (const e of entries) {
      if (e.status !== BillOfEntryStatus.POSTED) voided.set(e.id, `bill of entry ${e.number}`);
      else books.push(billOfEntryOf(e, elsewhere(e.gstr2bDocument)));
    }
    return { books, voided, window: { from: iso(from), to: iso(to) } };
  }

  /** Links each unlinked document of the import to its bill or return by number; returns how many were linked. */
  private async matchOpen(tx: Prisma.TransactionClient, companyId: string, importId: string, gstin: string, period: Date, userId: string): Promise<number> {
    const documents = await tx.gstr2bDocument.findMany({ where: { importId } });
    const { books } = await this.books(tx, companyId, importId, gstin, period, documents);
    // A document someone unlinked stays unlinked until they link it by hand.
    const matches = autoMatch(documents.filter((d) => d.matchedBy !== UNLINKED).map(portalOf), books);
    const kindOf = new Map(books.map((b) => [b.id, b.kind]));
    const now = new Date();
    for (const [documentId, bookId] of matches) {
      const kind = kindOf.get(bookId);
      // An acceptance was given for the document unlinked (not in the books): a new link calls for a new look.
      await tx.gstr2bDocument.update({
        where: { id: documentId },
        data: {
          supplierBillId: kind === 'BILL' ? bookId : null,
          supplierReturnId: kind === 'RETURN' ? bookId : null,
          billOfEntryId: kind === 'BILL_OF_ENTRY' ? bookId : null,
          matchedBy: 'AUTO',
          matchedById: userId,
          matchedAt: now,
          wasMatched: true,
          ...NO_ACCEPTANCE,
        },
      });
    }
    return matches.size;
  }

  /**
   * Bills with GST from registered suppliers, and bills of entry (slice 9.4b, once the 2B's import section is read),
   * dated up to the end of the month, that no 2B document is linked to or suggested for: credit the books take that the
   * portal does not show yet.
   */
  private missingIn2b(header: { period: Date; skipped?: Prisma.JsonValue }, books: Books, documents: StoredDocument[], suggestions: Map<string, string>): BookDocument[] {
    const to = iso(endOfMonth(header.period));
    const read = importsRead(header.skipped);
    const linked = new Set(documents.flatMap((d) => [d.supplierBillId, d.supplierReturnId, d.billOfEntryId]).filter((x): x is string => Boolean(x)));
    const suggested = new Set(suggestions.values());
    return books.books
      .filter((b) => (b.kind === 'BILL' ? Boolean(b.supplierGstin) : b.kind === 'BILL_OF_ENTRY' && read) && !b.matchedIn && !linked.has(b.id) && !suggested.has(b.id) && b.date <= to)
      .filter((b) => b.igst.add(b.cgst).add(b.sgst).add(b.cess).gt(0))
      .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  }
}

// ------------------------------------------------------------------------------------------------- mapping

const billSelect = {
  id: true,
  billNumber: true,
  billDate: true,
  status: true,
  isOpening: true,
  supplierInvoiceNumber: true,
  supplierInvoiceDate: true,
  reverseCharge: true,
  taxableValue: true,
  totalIgst: true,
  totalCgst: true,
  totalSgst: true,
  totalCess: true,
  supplier: { select: { id: true, supplierName: true, taxId: true } },
} as const;

const returnSelect = {
  id: true,
  returnNumber: true,
  returnDate: true,
  status: true,
  supplierRef: true,
  supplierName: true,
  reverseCharge: true,
  taxableValue: true,
  totalIgst: true,
  totalCgst: true,
  totalSgst: true,
  totalCess: true,
  supplier: { select: { id: true, supplierName: true, taxId: true } },
} as const;

const billOfEntrySelect = {
  id: true,
  number: true,
  date: true,
  portCode: true,
  sezGstin: true,
  status: true,
  assessableValue: true,
  customsDuty: true,
  igst: true,
  cess: true,
  supplier: { select: { id: true, supplierName: true } },
} as const;

type BillRow = Prisma.SupplierBillHeaderGetPayload<{ select: typeof billSelect }>;
type BillOfEntryRow = Prisma.BillOfEntryGetPayload<{ select: typeof billOfEntrySelect }>;
type ReturnRow = Prisma.SupplierReturnGetPayload<{ select: typeof returnSelect }>;

const isLiveBill = (status: SupplierBillStatus) => status !== SupplierBillStatus.VOID && status !== SupplierBillStatus.DRAFT;

function billOf(b: BillRow, matchedIn: string | null): BookDocument {
  return {
    id: b.id,
    kind: 'BILL',
    number: b.billNumber,
    supplierNumber: b.supplierInvoiceNumber,
    date: iso(b.supplierInvoiceDate ?? b.billDate),
    bookedOn: iso(b.billDate),
    supplierId: b.supplier.id,
    supplierName: b.supplier.supplierName,
    supplierGstin: gstinOf(b.supplier.taxId),
    reverseCharge: b.reverseCharge,
    ...toAmounts({ taxable: b.taxableValue, igst: b.totalIgst, cgst: b.totalCgst, sgst: b.totalSgst, cess: b.totalCess }),
    matchedIn,
  };
}

function returnOf(r: ReturnRow, matchedIn: string | null): BookDocument {
  return {
    id: r.id,
    kind: 'RETURN',
    number: r.returnNumber,
    supplierNumber: r.supplierRef,
    date: iso(r.returnDate),
    bookedOn: iso(r.returnDate),
    supplierId: r.supplier?.id ?? null,
    supplierName: r.supplier?.supplierName ?? r.supplierName,
    supplierGstin: gstinOf(r.supplier?.taxId),
    reverseCharge: r.reverseCharge,
    ...toAmounts({ taxable: r.taxableValue, igst: r.totalIgst, cgst: r.totalCgst, sgst: r.totalSgst, cess: r.totalCess }),
    matchedIn,
  };
}

/**
 * A bill of entry (slice 9.4b) as matching sees it: told apart by its port, its value the assessable value plus the
 * duty (what the IGST is charged on), its party the overseas supplier or the SEZ unit when known.
 */
function billOfEntryOf(e: BillOfEntryRow, matchedIn: string | null): BookDocument {
  return {
    id: e.id,
    kind: 'BILL_OF_ENTRY',
    number: e.number,
    supplierNumber: e.number,
    date: iso(e.date),
    bookedOn: iso(e.date),
    supplierId: e.supplier?.id ?? null,
    supplierName: e.supplier?.supplierName ?? 'Customs',
    supplierGstin: e.sezGstin,
    reverseCharge: false,
    ...toAmounts({ taxable: e.assessableValue.add(e.customsDuty), igst: e.igst, cgst: 0, sgst: 0, cess: e.cess }),
    matchedIn,
    portCode: e.portCode,
  };
}

/** A document as the same one in another upload of the month: its section, type, supplier (or port), number and date. */
function keyOf(section: string, documentType: string, supplierGstin: string, numberKey: string, date: string): string {
  return `${section}|${documentType}|${supplierGstin}|${numberKey}|${date}`;
}

/** A stored document's identity in its 2B, kept when the 2B is uploaded again (see the upload's carried links). */
const documentKey = (d: Pick<StoredDocument, 'section' | 'documentType' | 'supplierGstin' | 'portCode' | 'numberKey' | 'documentDate'>) =>
  keyOf(d.section, d.documentType, partyOf(d), d.numberKey, iso(d.documentDate));

function portalOf(d: StoredDocument): PortalDocument {
  return {
    id: d.id,
    documentType: d.documentType,
    supplierGstin: d.supplierGstin,
    supplierName: d.supplierName,
    number: d.number,
    numberKey: d.numberKey,
    date: iso(d.documentDate),
    reverseCharge: d.reverseCharge,
    itcAvailable: d.itcAvailable,
    ...toAmounts({ taxable: d.taxableValue, igst: d.igst, cgst: d.cgst, sgst: d.sgst, cess: d.cess }),
    supplierBillId: d.supplierBillId,
    supplierReturnId: d.supplierReturnId,
    billOfEntryId: d.billOfEntryId,
    portCode: d.portCode,
    amended: d.amended,
    accepted: Boolean(d.acceptedAt),
    unlinked: d.matchedBy === UNLINKED,
  };
}

function bookOut(b: BookDocument) {
  return {
    id: b.id,
    kind: b.kind,
    number: b.number,
    supplierNumber: b.supplierNumber,
    date: b.date,
    supplierId: b.supplierId,
    supplierName: b.supplierName,
    supplierGstin: b.supplierGstin,
    portCode: b.portCode ?? null,
    reverseCharge: b.reverseCharge,
    taxable: b.taxable.toFixed(2),
    igst: b.igst.toFixed(2),
    cgst: b.cgst.toFixed(2),
    sgst: b.sgst.toFixed(2),
    cess: b.cess.toFixed(2),
  };
}

function endOfMonth(period: Date): Date {
  return new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 0));
}
