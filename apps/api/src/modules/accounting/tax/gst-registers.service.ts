import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CreditNoteStatus, InvoiceKind, InvoiceStatus, Prisma, ReturnStatus, SupplierBillStatus } from '@prisma/client';
import { businessDate, calendarDateIn, DEFAULT_TIME_ZONE, isValidTimeZone, toDateOnly } from '../../../common/utils/business-date';
import { isValidGstin } from '../../../common/utils/gstin';
import { partyGstStateCode, shopGstStateCode } from '../../../common/utils/place-of-supply';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  documentRegister,
  documentRegisterCsv,
  headerLine,
  hsnSummary,
  hsnSummaryCsv,
  itemRegister,
  itemRegisterCsv,
  type RegisterDocument,
  type RegisterLine,
  salesOrderLine,
} from './gst-registers';

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Each kind of document is capped, as other accounting reports cap long ranges. */
const MAX_ROWS = 5000;

export type GstRegisterQuery = { from?: string; to?: string; registrationId?: string; shopId?: string };
export type RegisterView = 'documents' | 'items';

type ShopInfo = { gstin: string | null; stateCode: string | null };

/** A document line stored with its own GST columns (invoice, credit note, bill or return lines). */
function storedLine(line: {
  hsnCode?: string | null;
  description?: string | null;
  quantity: Prisma.Decimal.Value;
  uom: string;
  gstRate: Prisma.Decimal.Value;
  taxable: Prisma.Decimal.Value;
  cgstAmount: Prisma.Decimal.Value;
  sgstAmount: Prisma.Decimal.Value;
  igstAmount: Prisma.Decimal.Value;
  cessAmount: Prisma.Decimal.Value;
  itcEligible?: boolean;
  product?: { hsnCode?: string | null; description?: string | null } | null;
}): RegisterLine {
  return {
    hsn: line.hsnCode?.trim() || line.product?.hsnCode?.trim() || null,
    description: line.description?.trim() || line.product?.description || '',
    quantity: D(line.quantity),
    uom: line.uom,
    rate: D(line.gstRate),
    taxable: D(line.taxable),
    cgst: D(line.cgstAmount),
    sgst: D(line.sgstAmount),
    igst: D(line.igstAmount),
    cess: D(line.cessAmount),
    ...(line.itcEligible === undefined ? {} : { itcEligible: line.itcEligible }),
  };
}

const validGstin = (taxId: string | null | undefined) => {
  const gstin = taxId?.trim().toUpperCase() ?? '';
  return isValidGstin(gstin) ? gstin : null;
};

/**
 * GST registers (accounting roadmap slice 4.4a): the sales register (invoices, debit notes and credit notes) and the
 * purchase register (supplier bills and returns to suppliers), document by document or line by line, and the HSN
 * summary of outward or inward supplies. A month to date by default; one GSTIN (its shops) or one shop if asked.
 */
@Injectable()
export class GstRegistersService {
  constructor(private readonly prisma: PrismaService) {}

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
    const codes = await this.prisma.hsnCode.findMany({ where: { companyId, description: { not: null } }, select: { code: true, description: true } });
    const descriptions = new Map(codes.map((c) => [c.code, c.description ?? '']));
    return { period, side: outward ? 'outward' : 'inward', ...hsnSummary(docs, { splitB2b: outward, hsnDescriptions: descriptions }) };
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
            where: { shopId: { in: shopIds }, invoiceDate: { gte: from, lte: to }, status: { notIn: [InvoiceStatus.VOID, InvoiceStatus.DRAFT] } },
            select: {
              id: true,
              invoiceNumber: true,
              invoiceDate: true,
              kind: true,
              shopId: true,
              placeOfSupply: true,
              totalValue: true,
              taxAmount: true,
              totalCgst: true,
              totalSgst: true,
              totalIgst: true,
              totalCess: true,
              customer,
              againstInvoice: { select: { invoiceNumber: true } },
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
              invoice: { select: { invoiceNumber: true, placeOfSupply: true } },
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
        const lines = inv.items.length
          ? inv.items.map((l) => storedLine({ ...l, taxable: l.taxableValue }))
          : inv.salesOrder?.items.length
            ? inv.salesOrder.items.map((l) => salesOrderLine(l))
            : [headerLine({ taxable: D(inv.totalValue).sub(inv.taxAmount), cgst: inv.totalCgst, sgst: inv.totalSgst, igst: inv.totalIgst, cess: inv.totalCess })];
        return {
          date: iso(inv.invoiceDate),
          documentType: inv.kind === InvoiceKind.DEBIT_NOTE ? ('DEBIT_NOTE' as const) : ('INVOICE' as const),
          documentId: inv.id,
          number: inv.invoiceNumber,
          reference: inv.againstInvoice?.invoiceNumber ?? null,
          partyId: inv.customer.id,
          partyName: inv.customer.customerName,
          partyGstin: validGstin(inv.customer.taxId),
          ownGstin: at.ownGstin,
          placeOfSupply: at.placeOfSupply,
          interState: interState(at.shopState, at.placeOfSupply, lines),
          reverseCharge: false,
          sign: 1 as const,
          lines,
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
          partyId: cn.customer.id,
          partyName: cn.customer.customerName,
          partyGstin: validGstin(cn.customer.taxId),
          ownGstin: at.ownGstin,
          placeOfSupply: at.placeOfSupply,
          interState: interState(at.shopState, at.placeOfSupply, lines),
          reverseCharge: false,
          sign: -1 as const,
          lines,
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
    const [bills, returns] = shopIds.length
      ? await Promise.all([
          this.prisma.supplierBillHeader.findMany({
            where: { shopId: { in: shopIds }, billDate: { gte: from, lte: to }, status: { notIn: [SupplierBillStatus.VOID, SupplierBillStatus.DRAFT] } },
            select: {
              id: true,
              billNumber: true,
              billDate: true,
              shopId: true,
              supplierInvoiceNumber: true,
              reverseCharge: true,
              taxableValue: true,
              totalCgst: true,
              totalSgst: true,
              totalIgst: true,
              totalCess: true,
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
              supplierBill: { select: { billNumber: true, supplierInvoiceNumber: true } },
              items: { select: { quantity: true, uom: true, gstRate: true, lineValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true, itcEligible: true, product } },
            },
            orderBy: [{ returnDate: 'asc' }, { returnNumber: 'asc' }],
            take: MAX_ROWS,
          }),
        ])
      : [[], []];

    const docs: RegisterDocument[] = [
      ...bills.map((bill) => {
        const shop = shops.get(bill.shopId);
        const lines = bill.items.length
          ? bill.items.map((l) => storedLine({ ...l, taxable: l.taxableValue }))
          : [headerLine({ taxable: bill.taxableValue, cgst: bill.totalCgst, sgst: bill.totalSgst, igst: bill.totalIgst, cess: bill.totalCess })];
        return {
          date: iso(bill.billDate),
          documentType: 'BILL' as const,
          documentId: bill.id,
          number: bill.billNumber,
          reference: bill.supplierInvoiceNumber,
          partyId: bill.supplier.id,
          partyName: bill.supplier.supplierName,
          partyGstin: validGstin(bill.supplier.taxId),
          ownGstin: shop?.gstin ?? null,
          placeOfSupply: shop?.stateCode ?? null,
          interState: interState(shop?.stateCode ?? null, partyGstStateCode(bill.supplier), lines),
          reverseCharge: bill.reverseCharge,
          sign: 1 as const,
          lines,
        };
      }),
      ...returns.map((ret) => {
        const shop = shops.get(ret.shopId);
        const lines = ret.items.length
          ? ret.items.map((l) => storedLine({ ...l, taxable: l.lineValue }))
          : [headerLine({ taxable: ret.taxableValue, cgst: ret.totalCgst, sgst: ret.totalSgst, igst: ret.totalIgst, cess: ret.totalCess })];
        return {
          date: iso(ret.returnDate),
          documentType: 'RETURN' as const,
          documentId: ret.id,
          number: ret.returnNumber,
          reference: ret.supplierBill?.supplierInvoiceNumber ?? ret.supplierBill?.billNumber ?? null,
          partyId: ret.supplier?.id ?? null,
          partyName: ret.supplier?.supplierName ?? ret.supplierName,
          partyGstin: validGstin(ret.supplier?.taxId),
          ownGstin: shop?.gstin ?? null,
          placeOfSupply: shop?.stateCode ?? null,
          interState: interState(shop?.stateCode ?? null, partyGstStateCode(ret.supplier ?? null), lines),
          reverseCharge: ret.reverseCharge,
          sign: -1 as const,
          lines,
        };
      }),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
    return { period: { from: iso(from), to: iso(to) }, docs };
  }
}

/** Inter-state when the two states differ; with a state unknown, when IGST was charged. */
function interState(ownState: string | null, otherState: string | null, lines: RegisterLine[]): boolean {
  if (ownState && otherState) return ownState !== otherState;
  return lines.some((l) => l.igst.gt(0));
}
