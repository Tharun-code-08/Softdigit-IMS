import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { toBase } from '../../accounting/fx/exchange-rates';
import { documentRate } from '../../accounting/posting/document-fx';
import { BillOfEntryStatus, CreditNoteStatus, InvoiceKind, InvoiceStatus, Prisma, ReturnStatus, SupplierBillStatus } from '@prisma/client';
import { businessDate, calendarDateIn, DEFAULT_TIME_ZONE, isValidTimeZone, toDateOnly } from '../../../common/utils/business-date';
import { isValidGstin } from '../../../common/utils/gstin';
import { partyGstStateCode, shopGstStateCode } from '../../../common/utils/place-of-supply';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  documentRegister,
  documentRegisterCsv,
  headerLine,
  hsnSummary,
  importOfGoodsLines,
  hsnSummaryCsv,
  itemRegister,
  itemRegisterCsv,
  type RegisterDocument,
  type RegisterLine,
  salesOrderLine,
  storedLine,
} from './gst-registers';
import { buildGstr1, gstr1Json, type IssuedDocument } from './gstr1';
import { buildGstr3b, fromSupplierWithoutTaxId, gstr3bJson } from './gstr3b';
import { monthName } from './gstr2b';
import { noTax, type Tax } from './gstr2b-itc';
import { Gstr2bService } from './gstr2b.service';
import { addTax } from './gstr3b-reclaims';
import { Gstr3bReclaimsService } from './gstr3b-reclaims.service';

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Each kind of document is capped, as other accounting reports cap long ranges. */
const MAX_ROWS = 5000;

export type GstRegisterQuery = { from?: string; to?: string; registrationId?: string; shopId?: string };
export type RegisterView = 'documents' | 'items';
export type ReturnMonthQuery = { month: string; registrationId?: string; shopId?: string; itc?: ItcSource };
/** Where GSTR-3B's input tax credit comes from: the month's GSTR-2B when uploaded (the default), or the books. */
export type ItcSource = 'auto' | 'books';

type ShopInfo = { gstin: string | null; stateCode: string | null };

const validGstin = (taxId: string | null | undefined) => {
  const gstin = taxId?.trim().toUpperCase() ?? '';
  return isValidGstin(gstin) ? gstin : null;
};

/**
 * GST registers (accounting roadmap slice 4.4a): the sales register (invoices, debit notes and credit notes) and the
 * purchase register (supplier bills and returns to suppliers), document by document or line by line, and the HSN
 * summary of outward or inward supplies; GSTR-1 (4.4b) and GSTR-3B (4.4c) from the same documents. A month to date by
 * default; one GSTIN (its shops) or one shop if asked.
 */
/** A register line's money in the base currency at the document's rate; unchanged at 1. */
const lineInBase = (line: RegisterLine, rate: Prisma.Decimal): RegisterLine =>
  rate.eq(1) ? line : { ...line, taxable: toBase(line.taxable, rate), cgst: toBase(line.cgst, rate), sgst: toBase(line.sgst, rate), igst: toBase(line.igst, rate), cess: toBase(line.cess, rate) };

@Injectable()
export class GstRegistersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gstr2b: Gstr2bService,
    private readonly reclaims: Gstr3bReclaimsService,
  ) {}

  async salesRegister(companyId: string, query: GstRegisterQuery & { view?: RegisterView }) {
    const { period, docs } = await this.sales(companyId, query);
    return { period, view: query.view ?? 'documents', ...(query.view === 'items' ? itemRegister(docs) : documentRegister(docs)) };
  }

  async purchaseRegister(companyId: string, query: GstRegisterQuery & { view?: RegisterView }) {
    const { period, docs } = await this.purchases(companyId, query);
    return { period, view: query.view ?? 'documents', ...(query.view === 'items' ? itemRegister(docs, true) : documentRegister(docs, true)) };
  }

  /** HSN summary: outward supplies (by B2B and B2C, as GSTR-1 table 12) or inward supplies, net of notes and returns. */
  async hsnSummary(companyId: string, query: GstRegisterQuery & { side?: 'outward' | 'inward' }) {
    const outward = query.side !== 'inward';
    const { period, docs } = outward ? await this.sales(companyId, query) : await this.purchases(companyId, query);
    return { period, side: outward ? 'outward' : 'inward', ...hsnSummary(docs, { splitB2b: outward, hsnDescriptions: await this.hsnDescriptions(companyId) }) };
  }

  async salesRegisterCsv(companyId: string, query: GstRegisterQuery & { view?: RegisterView }) {
    const { period, docs } = await this.sales(companyId, query);
    const view = query.view ?? 'documents';
    const content = view === 'items' ? itemRegisterCsv(itemRegister(docs).rows, false) : documentRegisterCsv(documentRegister(docs).rows, false);
    return { filename: `sales-register-${view}-${period.from}-to-${period.to}.csv`, content };
  }

  async purchaseRegisterCsv(companyId: string, query: GstRegisterQuery & { view?: RegisterView }) {
    const { period, docs } = await this.purchases(companyId, query);
    const view = query.view ?? 'documents';
    const content = view === 'items' ? itemRegisterCsv(itemRegister(docs, true).rows, true) : documentRegisterCsv(documentRegister(docs, true).rows, true);
    return { filename: `purchase-register-${view}-${period.from}-to-${period.to}.csv`, content };
  }

  async hsnSummaryCsv(companyId: string, query: GstRegisterQuery & { side?: 'outward' | 'inward' }) {
    const summary = await this.hsnSummary(companyId, query);
    return { filename: `hsn-summary-${summary.side}-${summary.period.from}-to-${summary.period.to}.csv`, content: hsnSummaryCsv(summary.rows, summary.side === 'outward') };
  }

  /** GSTR-1 for the period (this month to date by default), with the GSTIN it is for when the scope has one. */
  async gstr1(companyId: string, query: GstRegisterQuery) {
    const { period, docs } = await this.sales(companyId, query);
    const [issued, descriptions, gstins] = await Promise.all([this.issued(companyId, query, period), this.hsnDescriptions(companyId), this.gstins(companyId, query)]);
    const report = buildGstr1(docs, issued, { hsnDescriptions: descriptions });
    const inactive = await this.inactiveGstinWarning(companyId, docs);
    return { period, gstin: gstins.length === 1 ? gstins[0] : null, gstins, ...report, warnings: inactive ? [...report.warnings, inactive] : report.warnings };
  }

  /** B2B documents to GSTINs the GST portal last reported as cancelled, suspended or inactive (4.5c lookups). */
  private async inactiveGstinWarning(companyId: string, docs: RegisterDocument[]): Promise<string | null> {
    const parties = [...new Set(docs.map((d) => d.partyGstin).filter((g): g is string => Boolean(g)))];
    if (!parties.length) return null;
    const inactive = await this.prisma.gstinLookup.findMany({
      where: { companyId, gstin: { in: parties }, status: { not: 'ACTIVE' } },
      select: { gstin: true, status: true },
      orderBy: { gstin: 'asc' },
    });
    if (!inactive.length) return null;
    const count = docs.filter((d) => inactive.some((g) => g.gstin === d.partyGstin)).length;
    const list = inactive.map((g) => `${g.gstin} (${g.status.toLowerCase()})`).join(', ');
    return `${count} B2B document${count === 1 ? ' is' : 's are'} to GSTIN${inactive.length === 1 ? '' : 's'} the GST portal reported as not active: ${list}. Check them before filing.`;
  }

  /** GSTR-1 for one GSTIN and month in the GST portal's JSON. GSTR-1 is filed per GSTIN, so the scope must have exactly one. */
  async gstr1Json(companyId: string, query: ReturnMonthQuery) {
    const { scope, gstin, fp } = await this.returnScope(companyId, query, 'GSTR-1');
    const report = await this.gstr1(companyId, scope);
    return { filename: `GSTR1_${gstin}_${fp}.json`, content: JSON.stringify(gstr1Json(report, gstin, fp), null, 2) };
  }

  /**
   * GSTR-3B for the period (this month to date by default): outward and reverse charge supplies, inter-state supplies
   * to unregistered persons, input tax credit, and exempt inward supplies; with the GSTIN when the scope has one.
   */
  async gstr3b(companyId: string, query: GstRegisterQuery & { itc?: ItcSource }) {
    return (await this.gstr3bDetail(companyId, query)).report;
  }

  /**
   * GSTR-3B with what marking it as filed records (slice 9.7): the month's reclaimable 4(B)(2) document by document,
   * and what it takes back under 4(D)(1).
   */
  async gstr3bDetail(companyId: string, query: GstRegisterQuery & { itc?: ItcSource }) {
    const [sales, purchases, gstins] = await Promise.all([this.sales(companyId, query), this.purchases(companyId, query), this.gstins(companyId, query)]);
    const gstin = gstins.length === 1 ? gstins[0] : null;
    const month = wholeMonth(sales.period);
    // Table 4 from the GSTIN's GSTR-2B for the month (slice 9.2), when there is one and the return is that whole month
    // for that whole GSTIN; else from the books, saying why.
    const fromGstr2b = query.itc !== 'books' && gstin && month && !query.shopId ? await this.gstr2b.itcForReturn(companyId, gstin, month) : null;
    const itcNotes: string[] = [];
    if (fromGstr2b) {
      itcNotes.push(...fromGstr2b.itc.notes);
      if (fromGstr2b.heldBackBills) {
        itcNotes.push(`${fromGstr2b.heldBackBills} bill${fromGstr2b.heldBackBills === 1 ? '' : 's'} with ${money(fromGstr2b.heldBack)} of credit ${fromGstr2b.heldBackBills === 1 ? 'is' : 'are'} not in any GSTR-2B yet; the credit is taken in the month the 2B shows ${fromGstr2b.heldBackBills === 1 ? 'it' : 'them'}`);
      }
      // Bills from suppliers with no GSTIN are in no GSTR-2B: their credit stays from the books. Imported goods' credit
      // is on bills of entry, matched to the 2B's import section (9.4b).
      const unregistered = purchases.docs.filter((d) => fromSupplierWithoutTaxId(d) && d.lines.some((l) => l.rate.gt(0) && (l.igst.gt(0) || l.cgst.gt(0) || l.sgst.gt(0) || l.cess.gt(0)))).length;
      if (unregistered) {
        itcNotes.push(`Credit on ${unregistered} bill${unregistered === 1 ? '' : 's'} from suppliers with no GSTIN is taken from the books, as no GSTR-2B shows ${unregistered === 1 ? 'it' : 'them'}: record the supplier's GSTIN, or for imported goods a bill of entry`);
      }
      // Bills of entry: 4(A)(1) as the 2B's import section shows it (9.4b), the books' not in it yet held back; a 2B
      // uploaded before that section was read leaves 4(A)(1) to the books.
      if (!fromGstr2b.importsRead) {
        const billsOfEntry = purchases.docs.filter((d) => d.documentType === 'BILL_OF_ENTRY').length;
        if (billsOfEntry) {
          itcNotes.push(`4(A)(1) is the IGST and cess on ${billsOfEntry} bill${billsOfEntry === 1 ? '' : 's'} of entry in the books: this GSTR-2B was uploaded before its import section was read here. Upload it again to take 4(A)(1) as it shows it`);
        }
      } else if (fromGstr2b.heldBackBillsOfEntry) {
        const n = fromGstr2b.heldBackBillsOfEntry;
        itcNotes.push(`${n} bill${n === 1 ? '' : 's'} of entry with ${money(fromGstr2b.heldBackImports)} of credit ${n === 1 ? 'is' : 'are'} not in any GSTR-2B yet; the credit is taken in the month the 2B shows ${n === 1 ? 'it' : 'them'}`);
      }
    } else if (query.itc === 'books') {
      itcNotes.push('Input tax credit is from the books, as asked');
    } else if (!gstin) {
      itcNotes.push('Input tax credit is from the books: a GSTR-2B is per GSTIN, and these shops have none or several');
    } else if (!month) {
      itcNotes.push('Input tax credit is from the books: a GSTR-2B covers a whole month, and this period is not one');
    } else if (query.shopId) {
      itcNotes.push('Input tax credit is from the books: a GSTR-2B covers the whole GSTIN, not one shop');
    } else {
      itcNotes.push(`Input tax credit is from the books, which may take credit the portal does not allow: upload the GSTR-2B for ${monthName(month)} to take it as GSTR-2B shows it`);
    }
    // From the books for one GSTIN's whole month: bills already taken through an earlier month's GSTR-2B count again.
    if (!fromGstr2b && gstin && month && !query.shopId) {
      const takenEarlier = await this.gstr2b.billsTakenEarlier(companyId, gstin, month);
      if (takenEarlier) {
        itcNotes.push(`${takenEarlier} bill${takenEarlier === 1 ? '' : 's'} booked this month ${takenEarlier === 1 ? 'was' : 'were'} already taken in an earlier month's GSTR-2B, so the books count ${takenEarlier === 1 ? 'its' : 'their'} credit again here: upload this month's GSTR-2B to take credit as it shows it`);
      }
    }
    // 4(D)(1): what earlier filed months reversed and this month takes back, and whether this month is marked as filed.
    const reversals = fromGstr2b ? fromGstr2b.itc.reversals : [];
    const reversedNow = reversals.reduce((t, r) => addTax(t, r.tax), noTax());
    const months = gstin && month && !query.shopId ? await this.reclaims.forMonth(companyId, gstin, month, Boolean(fromGstr2b), reversedNow) : null;
    if (months) itcNotes.push(...months.reclaims.notes);
    const reclaimed = fromGstr2b && months ? months.reclaims : null;
    const tax = (t: Tax) => ({ igst: t.igst.toFixed(2), cgst: t.cgst.toFixed(2), sgst: t.sgst.toFixed(2), cess: t.cess.toFixed(2) });
    const filing = months?.filing ?? null;
    const report = {
      period: sales.period,
      gstin,
      gstins,
      ...buildGstr3b(sales.docs, purchases.docs, fromGstr2b ? { ...fromGstr2b.itc, reclaimed: reclaimed?.total } : undefined),
      itcSource: fromGstr2b ? ('GSTR2B' as const) : ('BOOKS' as const),
      gstr2b: fromGstr2b ? fromGstr2b.import : null,
      itcReversedBreakdown: fromGstr2b
        ? { creditNotes: tax(fromGstr2b.itc.breakdown.creditNotes), notInBooks: tax(fromGstr2b.itc.breakdown.notInBooks), aboveBooks: tax(fromGstr2b.itc.breakdown.aboveBooks), amendmentsDown: tax(fromGstr2b.itc.breakdown.amendmentsDown) }
        : null,
      itcHeldBack: fromGstr2b ? { ...tax(fromGstr2b.heldBack), bills: fromGstr2b.heldBackBills } : null,
      /** 4(D)(1) document by document (slice 9.7). */
      itcReclaimed: reclaimed
        ? reclaimed.documents.map((d) => ({ month: d.sourceMonth, document: d.label, reason: d.reason, reversed: tax(d.reversed), reclaimedBefore: tax(d.reclaimedBefore), reclaimed: tax(d.reclaimed) }))
        : [],
      /** This month's 4(B)(2) that may be taken back later: recorded when the month is marked as filed. */
      itcReclaimable: fromGstr2b ? { ...tax(reversedNow), documents: reversals.length } : null,
      /** The reclaim ledger's balance before this month, from the months marked as filed here. */
      reclaimBalance: months ? tax(months.balanceBefore) : null,
      /** Whether this GSTIN's month is marked as filed (one GSTIN's whole month only). */
      filing: filing ? { id: filing.id, filedOn: iso(filing.filedOn), arn: filing.arn, itcSource: filing.itcSource as 'GSTR2B' | 'BOOKS', markedAt: filing.createdAt.toISOString() } : null,
      itcNotes,
    };
    return { report, month: gstin && month && !query.shopId ? month : null, reversals, reclaims: reclaimed?.documents ?? [], filed: Boolean(filing) };
  }

  /** GSTR-3B for one GSTIN and month in the GST portal's JSON. */
  async gstr3bJson(companyId: string, query: ReturnMonthQuery) {
    const { scope, gstin, fp } = await this.returnScope(companyId, query, 'GSTR-3B');
    // The same input tax credit as the GSTR-3B shown for the month: from its GSTR-2B unless the books are asked for.
    const report = await this.gstr3b(companyId, { ...scope, itc: query.itc });
    return { filename: `GSTR3B_${gstin}_${fp}.json`, content: JSON.stringify(gstr3bJson(report, gstin, fp), null, 2) };
  }

  /** A return's month (YYYY-MM) as a period, and the one GSTIN it is filed under (returns are filed per GSTIN). */
  async returnScope(companyId: string, query: ReturnMonthQuery, returnName: string) {
    const match = /^(\d{4})-(\d{2})$/.exec(query.month);
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) throw new BadRequestException('The month is YYYY-MM');
    const [year, month] = [Number(match[1]), Number(match[2])];
    const scope = { from: iso(new Date(Date.UTC(year, month - 1, 1))), to: iso(new Date(Date.UTC(year, month, 0))), registrationId: query.registrationId, shopId: query.shopId };
    const gstins = await this.gstins(companyId, scope);
    if (gstins.length === 0) throw new BadRequestException(`These shops have no GSTIN to file ${returnName} under`);
    if (gstins.length > 1) throw new BadRequestException(`${returnName} is filed per GSTIN: choose one`);
    return { scope, gstin: gstins[0], fp: `${match[2]}${match[1]}` };
  }

  // ---------------------------------------------------------------- loading

  /** The period: the dates given, else this month to date in the company's calendar. */
  private async period(companyId: string, query: GstRegisterQuery): Promise<{ from: Date; to: Date }> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    const timeZone = isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE;
    const today = businessDate(new Date(), timeZone);
    const local = calendarDateIn(new Date(), timeZone);
    const from = query.from ? new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`) : toDateOnly({ year: local.year, month: local.month, day: 1 });
    const to = query.to ? new Date(`${query.to.slice(0, 10)}T00:00:00.000Z`) : today;
    if (to < from) throw new BadRequestException('The end date is before the start date');
    return { from, to };
  }

  /** The company's shops in scope (one GSTIN's, or one shop), with the GSTIN and state each issues under. */
  private async shops(companyId: string, query: GstRegisterQuery): Promise<Map<string, ShopInfo>> {
    if (query.registrationId) {
      const registration = await this.prisma.gstRegistration.findFirst({ where: { id: query.registrationId, companyId }, select: { id: true } });
      if (!registration) throw new NotFoundException('GST registration not found');
    }
    const shops = await this.prisma.shop.findMany({
      where: { companyId, ...(query.shopId ? { id: query.shopId } : {}), ...(query.registrationId ? { gstRegistrationId: query.registrationId } : {}) },
      select: { id: true, taxId: true, gstRegistration: { select: { gstin: true, stateCode: true } } },
    });
    if (query.shopId && shops.length === 0) throw new NotFoundException('Shop not found in this company');
    return new Map(shops.map((s) => [s.id, { gstin: s.gstRegistration?.gstin ?? validGstin(s.taxId), stateCode: shopGstStateCode(s) }]));
  }

  /** The company's HSN code descriptions. */
  private async hsnDescriptions(companyId: string): Promise<Map<string, string>> {
    const codes = await this.prisma.hsnCode.findMany({ where: { companyId, description: { not: null } }, select: { code: true, description: true } });
    return new Map(codes.map((c) => [c.code, c.description ?? '']));
  }

  /** The distinct GSTINs the shops in scope issue under. */
  private async gstins(companyId: string, query: GstRegisterQuery): Promise<string[]> {
    const shops = await this.shops(companyId, query);
    return [...new Set([...shops.values()].map((s) => s.gstin).filter((g): g is string => Boolean(g)))].sort();
  }

  /** Every invoice, debit note and credit note numbered in the period, cancelled (void) ones included, for table 13. */
  private async issued(companyId: string, query: GstRegisterQuery, period: { from: string; to: string }): Promise<IssuedDocument[]> {
    const shopIds = [...(await this.shops(companyId, query)).keys()];
    if (!shopIds.length) return [];
    const range = { gte: new Date(`${period.from}T00:00:00.000Z`), lte: new Date(`${period.to}T00:00:00.000Z`) };
    const [invoices, credits] = await Promise.all([
      this.prisma.invoiceHeader.findMany({ where: { shopId: { in: shopIds }, invoiceDate: range, status: { not: InvoiceStatus.DRAFT }, isOpening: false }, select: { invoiceNumber: true, kind: true, status: true }, take: MAX_ROWS * 2 }),
      this.prisma.creditNote.findMany({ where: { shopId: { in: shopIds }, creditDate: range, status: { not: CreditNoteStatus.DRAFT } }, select: { creditNumber: true, status: true }, take: MAX_ROWS * 2 }),
    ]);
    return [
      ...invoices.map((i) => ({ kind: i.kind === InvoiceKind.DEBIT_NOTE ? ('DEBIT_NOTE' as const) : ('INVOICE' as const), number: i.invoiceNumber, cancelled: i.status === InvoiceStatus.VOID })),
      ...credits.map((c) => ({ kind: 'CREDIT_NOTE' as const, number: c.creditNumber, cancelled: c.status === CreditNoteStatus.VOID })),
    ];
  }

  /** Invoices, debit notes and credit notes in the period, as signed register documents. */
  private async sales(companyId: string, query: GstRegisterQuery) {
    const { from, to } = await this.period(companyId, query);
    const shops = await this.shops(companyId, query);
    const shopIds = [...shops.keys()];
    const lineSelect = { hsnCode: true, description: true, quantity: true, uom: true, gstRate: true, taxableValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true } as const;
    const customer = { select: { id: true, customerName: true, taxId: true, state: true } } as const;
    const [invoices, credits] = shopIds.length
      ? await Promise.all([
          this.prisma.invoiceHeader.findMany({
            where: { shopId: { in: shopIds }, invoiceDate: { gte: from, lte: to }, status: { notIn: [InvoiceStatus.VOID, InvoiceStatus.DRAFT] }, isOpening: false },
            select: {
              id: true,
              invoiceNumber: true,
              invoiceDate: true,
              kind: true,
              shopId: true,
              placeOfSupply: true,
              totalValue: true,
              fxRateUsed: true,
              taxAmount: true,
              totalCgst: true,
              totalSgst: true,
              totalIgst: true,
              totalCess: true,
              customer,
              invoiceType: true,
              exportPortCode: true,
              shippingBillNumber: true,
              shippingBillDate: true,
              againstInvoice: { select: { invoiceNumber: true, totalValue: true } },
              items: { orderBy: { lineNo: 'asc' }, select: lineSelect },
              salesOrder: {
                select: { items: { select: { quantity: true, uom: true, lineValue: true, taxAmount: true, cgstRate: true, sgstRate: true, igstRate: true, cessAmount: true, product: { select: { hsnCode: true, description: true } } } } },
              },
            },
            orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
            take: MAX_ROWS,
          }),
          this.prisma.creditNote.findMany({
            where: { shopId: { in: shopIds }, creditDate: { gte: from, lte: to }, status: { notIn: [CreditNoteStatus.VOID, CreditNoteStatus.DRAFT] } },
            select: {
              id: true,
              creditNumber: true,
              creditDate: true,
              shopId: true,
              taxableValue: true,
              cgstAmount: true,
              sgstAmount: true,
              igstAmount: true,
              cessAmount: true,
              customer,
              invoice: { select: { invoiceNumber: true, placeOfSupply: true, totalValue: true, invoiceType: true } },
              items: { orderBy: { lineNo: 'asc' }, select: lineSelect },
              return: {
                select: {
                  items: {
                    select: { quantity: true, uom: true, cgstRate: true, sgstRate: true, igstRate: true, taxableValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true, product: { select: { hsnCode: true, description: true } } },
                  },
                },
              },
            },
            orderBy: [{ creditDate: 'asc' }, { creditNumber: 'asc' }],
            take: MAX_ROWS,
          }),
        ])
      : [[], []];

    const where = (shopId: string, given: string | null, party: { taxId: string | null; state: string | null }) => {
      const shop = shops.get(shopId);
      const placeOfSupply = given ?? partyGstStateCode(party) ?? shop?.stateCode ?? null;
      return { ownGstin: shop?.gstin ?? null, placeOfSupply, shopState: shop?.stateCode ?? null };
    };
    const docs: RegisterDocument[] = [
      ...invoices.map((inv) => {
        const at = where(inv.shopId, inv.placeOfSupply, inv.customer);
        const documentLines = inv.items.length
          ? inv.items.map((l) => storedLine({ ...l, taxable: l.taxableValue }))
          : inv.salesOrder?.items.length
            ? inv.salesOrder.items.map((l) => salesOrderLine(l))
            : [headerLine({ taxable: D(inv.totalValue).sub(inv.taxAmount), cgst: inv.totalCgst, sgst: inv.totalSgst, igst: inv.totalIgst, cess: inv.totalCess })];
        // GST returns are in rupees: a foreign-currency invoice's values at its rate (6.1b).
        const lines = documentLines.map((l) => lineInBase(l, documentRate(inv)));
        return {
          date: iso(inv.invoiceDate),
          documentType: inv.kind === InvoiceKind.DEBIT_NOTE ? ('DEBIT_NOTE' as const) : ('INVOICE' as const),
          documentId: inv.id,
          number: inv.invoiceNumber,
          reference: inv.againstInvoice?.invoiceNumber ?? null,
          referenceValue: inv.againstInvoice ? D(inv.againstInvoice.totalValue) : null,
          partyId: inv.customer.id,
          partyName: inv.customer.customerName,
          partyGstin: validGstin(inv.customer.taxId),
          ownGstin: at.ownGstin,
          placeOfSupply: at.placeOfSupply,
          interState: interState(at.shopState, at.placeOfSupply, lines),
          reverseCharge: false,
          sign: 1 as const,
          lines,
          invoiceType: inv.invoiceType,
          exportDetails: { portCode: inv.exportPortCode, shippingBillNumber: inv.shippingBillNumber, shippingBillDate: inv.shippingBillDate ? iso(inv.shippingBillDate) : null },
        };
      }),
      ...credits.map((cn) => {
        const at = where(cn.shopId, cn.invoice?.placeOfSupply ?? null, cn.customer);
        const lines = cn.items.length
          ? cn.items.map((l) => storedLine({ ...l, taxable: l.taxableValue }))
          : cn.return?.items.length
            ? cn.return.items.map((l) =>
                storedLine({ ...l, gstRate: D(l.cgstRate).add(l.sgstRate).add(l.igstRate), taxable: l.taxableValue }),
              )
            : [headerLine({ taxable: cn.taxableValue, cgst: cn.cgstAmount, sgst: cn.sgstAmount, igst: cn.igstAmount, cess: cn.cessAmount })];
        return {
          date: iso(cn.creditDate),
          documentType: 'CREDIT_NOTE' as const,
          documentId: cn.id,
          number: cn.creditNumber,
          reference: cn.invoice?.invoiceNumber ?? null,
          referenceValue: cn.invoice ? D(cn.invoice.totalValue) : null,
          partyId: cn.customer.id,
          partyName: cn.customer.customerName,
          partyGstin: validGstin(cn.customer.taxId),
          ownGstin: at.ownGstin,
          placeOfSupply: at.placeOfSupply,
          interState: interState(at.shopState, at.placeOfSupply, lines),
          reverseCharge: false,
          sign: -1 as const,
          lines,
          invoiceType: cn.invoice?.invoiceType,
        };
      }),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
    return { period: { from: iso(from), to: iso(to) }, docs };
  }

  /** Supplier bills and returns to suppliers in the period, as signed register documents. */
  private async purchases(companyId: string, query: GstRegisterQuery) {
    const { from, to } = await this.period(companyId, query);
    const shops = await this.shops(companyId, query);
    const shopIds = [...shops.keys()];
    const product = { select: { hsnCode: true, description: true } } as const;
    const supplier = { select: { id: true, supplierName: true, taxId: true, state: true } } as const;
    const [bills, returns, billsOfEntry] = shopIds.length
      ? await Promise.all([
          this.prisma.supplierBillHeader.findMany({
            where: { shopId: { in: shopIds }, billDate: { gte: from, lte: to }, status: { notIn: [SupplierBillStatus.VOID, SupplierBillStatus.DRAFT] }, isOpening: false },
            select: {
              id: true,
              billNumber: true,
              billDate: true,
              shopId: true,
              supplierInvoiceNumber: true,
              reverseCharge: true,
              isImport: true,
              taxableValue: true,
              totalCgst: true,
              totalSgst: true,
              totalIgst: true,
              totalCess: true,
              fxRateUsed: true,
              supplier,
              items: {
                orderBy: { lineNo: 'asc' },
                select: { hsnCode: true, description: true, quantity: true, uom: true, gstRate: true, taxableValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true, itcEligible: true, product },
              },
            },
            orderBy: [{ billDate: 'asc' }, { billNumber: 'asc' }],
            take: MAX_ROWS,
          }),
          this.prisma.supplierReturn.findMany({
            where: { shopId: { in: shopIds }, returnDate: { gte: from, lte: to }, status: { in: [ReturnStatus.POSTED, ReturnStatus.ACKNOWLEDGED, ReturnStatus.DONE] } },
            select: {
              id: true,
              returnNumber: true,
              returnDate: true,
              shopId: true,
              supplierName: true,
              reverseCharge: true,
              taxableValue: true,
              totalCgst: true,
              totalSgst: true,
              totalIgst: true,
              totalCess: true,
              supplier,
              supplierBill: { select: { billNumber: true, supplierInvoiceNumber: true, isImport: true } },
              items: { select: { quantity: true, uom: true, gstRate: true, lineValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true, itcEligible: true, product } },
            },
            orderBy: [{ returnDate: 'asc' }, { returnNumber: 'asc' }],
            take: MAX_ROWS,
          }),
          // Bills of entry (slice 9.4): the IGST and cess paid at customs on imported goods.
          this.prisma.billOfEntry.findMany({
            where: { shopId: { in: shopIds }, date: { gte: from, lte: to }, status: BillOfEntryStatus.POSTED },
            select: {
              id: true,
              number: true,
              date: true,
              shopId: true,
              gstin: true,
              portCode: true,
              sezGstin: true,
              supplier: { select: { id: true, supplierName: true } },
              lines: {
                orderBy: { lineNo: 'asc' },
                select: { hsnCode: true, description: true, quantity: true, uom: true, gstRate: true, assessableValue: true, customsDuty: true, igst: true, cess: true, itcEligible: true },
              },
            },
            orderBy: [{ date: 'asc' }, { number: 'asc' }],
            take: MAX_ROWS,
          }),
        ])
      : [[], [], []];

    const docs: RegisterDocument[] = [
      ...bills.flatMap((bill) => {
        const shop = shops.get(bill.shopId);
        const billLines = bill.items.length
          ? bill.items.map((l) => storedLine({ ...l, taxable: l.taxableValue }))
          : [headerLine({ taxable: bill.taxableValue, cgst: bill.totalCgst, sgst: bill.totalSgst, igst: bill.totalIgst, cess: bill.totalCess })];
        // GST returns are in rupees: a foreign-currency bill's (an import's) values at its rate (6.1c). An import of goods'
        // lines without GST are its bill of entry's to report; a bill left with none is not a register document.
        const lines = importOfGoodsLines(
          billLines.map((l) => lineInBase(l, documentRate(bill))),
          bill.isImport && !bill.reverseCharge,
        );
        if (!lines.length) return [];
        return [{
          date: iso(bill.billDate),
          documentType: 'BILL' as const,
          documentId: bill.id,
          number: bill.billNumber,
          reference: bill.supplierInvoiceNumber,
          partyId: bill.supplier.id,
          partyName: bill.supplier.supplierName,
          partyGstin: validGstin(bill.supplier.taxId),
          partyTaxIdGiven: Boolean(bill.supplier.taxId?.trim()),
          ownGstin: shop?.gstin ?? null,
          placeOfSupply: shop?.stateCode ?? null,
          // An import (slice 9.4) is inter-state, with or without GST on it.
          interState: bill.isImport || interState(shop?.stateCode ?? null, partyGstStateCode(bill.supplier), lines),
          reverseCharge: bill.reverseCharge,
          imported: bill.isImport,
          sign: 1 as const,
          lines,
        }];
      }),
      ...returns.flatMap((ret) => {
        const shop = shops.get(ret.shopId);
        const lines = importOfGoodsLines(
          ret.items.length
            ? ret.items.map((l) => storedLine({ ...l, taxable: l.lineValue }))
            : [headerLine({ taxable: ret.taxableValue, cgst: ret.totalCgst, sgst: ret.totalSgst, igst: ret.totalIgst, cess: ret.totalCess })],
          Boolean(ret.supplierBill?.isImport) && !ret.reverseCharge,
        );
        if (!lines.length) return [];
        return [{
          date: iso(ret.returnDate),
          documentType: 'RETURN' as const,
          documentId: ret.id,
          number: ret.returnNumber,
          reference: ret.supplierBill?.supplierInvoiceNumber ?? ret.supplierBill?.billNumber ?? null,
          partyId: ret.supplier?.id ?? null,
          partyName: ret.supplier?.supplierName ?? ret.supplierName,
          partyGstin: validGstin(ret.supplier?.taxId),
          partyTaxIdGiven: Boolean(ret.supplier?.taxId?.trim()),
          ownGstin: shop?.gstin ?? null,
          placeOfSupply: shop?.stateCode ?? null,
          interState: Boolean(ret.supplierBill?.isImport) || interState(shop?.stateCode ?? null, partyGstStateCode(ret.supplier ?? null), lines),
          reverseCharge: ret.reverseCharge,
          imported: ret.supplierBill?.isImport ?? false,
          sign: -1 as const,
          lines,
        }];
      }),
      // A bill of entry is an import of goods: inter-state (IGST), its lines' value the assessable value plus the duty
      // (what the IGST is charged on). Its party is the overseas supplier when known, or the SEZ unit it came from.
      ...billsOfEntry.map((boe) => {
        const shop = shops.get(boe.shopId);
        return {
          date: iso(boe.date),
          documentType: 'BILL_OF_ENTRY' as const,
          documentId: boe.id,
          number: boe.number,
          reference: boe.portCode,
          partyId: boe.supplier?.id ?? null,
          partyName: boe.supplier?.supplierName ?? 'Customs',
          partyGstin: validGstin(boe.sezGstin),
          ownGstin: boe.gstin,
          placeOfSupply: shop?.stateCode ?? null,
          interState: true,
          reverseCharge: false,
          imported: true,
          sign: 1 as const,
          lines: boe.lines.map((l) =>
            storedLine({
              hsnCode: l.hsnCode,
              description: l.description,
              quantity: l.quantity ?? 1,
              uom: l.uom ?? 'NOS',
              gstRate: l.gstRate,
              taxable: l.assessableValue.add(l.customsDuty),
              cgstAmount: 0,
              sgstAmount: 0,
              igstAmount: l.igst,
              cessAmount: l.cess,
              itcEligible: l.itcEligible,
            }),
          ),
        };
      }),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
    return { period: { from: iso(from), to: iso(to) }, docs };
  }
}

/** The month (YYYY-MM) when the period is exactly one calendar month, else null. */
function wholeMonth(period: { from: string; to: string }): string | null {
  const [y, m] = period.from.split('-').map(Number);
  if (!period.from.endsWith('-01')) return null;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return period.to === last ? period.from.slice(0, 7) : null;
}

/** A tax total in rupees, as notes print it. */
function money(t: Tax): string {
  return `₹${t.igst.add(t.cgst).add(t.sgst).add(t.cess).toFixed(2)}`;
}

/** Inter-state when the two states differ; with a state unknown, when IGST was charged. */
function interState(ownState: string | null, otherState: string | null, lines: RegisterLine[]): boolean {
  if (ownState && otherState) return ownState !== otherState;
  return lines.some((l) => l.igst.gt(0));
}
