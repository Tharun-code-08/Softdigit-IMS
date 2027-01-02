import { Injectable, Inject, Optional } from '@nestjs/common';
import { InvoiceStatus } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import { KIND_LABEL, numberEndings, numberRank, type DocumentRequest, type FindableKind } from './document-request';
import { PartyFinderService } from '../ai/tools/party-finder.service';

/** One document a person may pick: enough to recognise it, never its contents. */
export type FoundDocument = {
  kind: FindableKind;
  id: string;
  number: string;
  /** The customer or supplier. */
  party: string | null;
  /** The name of its shop: two shops can give the same number. */
  shop?: string;
  total: number | null;
  /** What is still owed on it (invoices). */
  due: number | null;
  date: Date | null;
  status: string;
};

export type FindResult = {
  items: FoundDocument[];
  /** How many match in all (items is at most `limit`). */
  total: number;
  /** Outstanding invoices: what is owed on all of them, not only the ones listed. */
  dueTotal?: number;
};

/** A receipt that was taken back: its number and amount are still shown, so the word goes beside them. */
const REVERSED = 'REVERSED';

/** A list message holds 10 rows. */
export const PICK_LIMIT = 10;
/** Candidates read when a number was typed: enough to rank, few enough to stay cheap. */
const RANK_POOL = 100;
const SHOP = { select: { shopName: true } } as const;

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const text = (q: string) => ({ contains: q, mode: 'insensitive' as const });

/** A document number matching what was typed, loosely enough to catch zero padding; `numberRank` decides which one. */
export const numbered = <F extends string>(field: F, typed: string): { OR: Array<Record<F, { contains?: string; endsWith?: string; mode: 'insensitive' }>> } => ({
  OR: [
    { [field]: { contains: typed, mode: 'insensitive' } } as Record<F, { contains: string; mode: 'insensitive' }>,
    ...numberEndings(typed).map((ending) => ({ [field]: { endsWith: ending, mode: 'insensitive' } }) as Record<F, { endsWith: string; mode: 'insensitive' }>),
  ],
});

/**
 * Finds the documents a person asked for, among the shops they may use. It never reads what is on a document: a PDF is
 * made later, as that person, by the document service, which checks access again at that moment. Everything here is
 * limited to the person's own shops (documents carry a shop, not a company; row-level security bounds the rest).
 */
@Injectable()
export class DocumentFinderService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(PartyFinderService) private readonly parties: PartyFinderService | null = null,
  ) {}

  async find(user: RequestUser, request: DocumentRequest, limit = PICK_LIMIT): Promise<FindResult> {
    const shopIds = accessibleShopIds(user);
    if (shopIds.length === 0) return { items: [], total: 0 };
    const pool = request.number ? RANK_POOL : limit;
    let found = await this.read(request, shopIds, pool);
    if (!found.items.length && request.party) {
      // Nobody by those very words: the customer or supplier they mean ("aasha", "kumar agency").
      const name = await this.partyMeant(user, request);
      if (name && name !== request.party) found = await this.read({ ...request, party: name }, shopIds, pool);
    }
    let items = found.items;
    let total = found.total;
    if (request.number) {
      // "42" means INV-00042, not INV-00142: the best matches only, and nothing at all when none really match.
      const ranked = items.map((d) => ({ d, rank: numberRank(d.number, request.number!) })).filter((r) => r.rank < 3);
      const best = Math.min(...ranked.map((r) => r.rank), 3);
      items = ranked.filter((r) => r.rank === best).map((r) => r.d);
      total = items.length;
    }
    return { items: items.slice(0, limit), total, ...(found.dueTotal !== undefined ? { dueTotal: found.dueTotal } : {}) };
  }

  private async partyMeant(user: RequestUser, request: DocumentRequest): Promise<string | null> {
    if (!this.parties) return null;
    if (request.kind === 'invoice' || request.kind === 'sales-order' || request.kind === 'payment') {
      const customer = await this.parties.customer(user, request.party!);
      return 'clarify' in customer ? null : customer.customerName;
    }
    const supplier = await this.parties.supplier(user, request.party!);
    return !supplier || 'clarify' in supplier ? null : supplier.supplierName;
  }

  /** One document by id, only when it is in the person's shops (used when they pick a row); null otherwise. */
  async byId(user: RequestUser, kind: FindableKind, id: string): Promise<FoundDocument | null> {
    const shopIds = accessibleShopIds(user);
    if (shopIds.length === 0) return null;
    const found = await this.read({ kind, latest: false, outstanding: false }, shopIds, 1, id);
    return found.items[0] ?? null;
  }

  private async read(request: DocumentRequest, shopIds: string[], take: number, id?: string): Promise<FindResult> {
    const base = { shopId: { in: shopIds }, ...(id ? { id } : {}) };
    const n = request.number;
    const party = request.party;
    switch (request.kind) {
      case 'purchase-order': {
        const where = { ...base, ...(n ? numbered('poNumber', n) : {}), ...(party ? { supplier: text(party) } : {}) };
        const [rows, total] = await Promise.all([
          this.prisma.purchaseOrderHeader.findMany({ where, orderBy: { createdAt: 'desc' }, take, select: { id: true, poNumber: true, supplier: true, totalValue: true, poDate: true, status: true, shop: SHOP } }),
          this.prisma.purchaseOrderHeader.count({ where }),
        ]);
        return { total, items: rows.map((r) => ({ kind: 'purchase-order', id: r.id, number: r.poNumber, party: r.supplier, shop: r.shop?.shopName, total: num(r.totalValue), due: null, date: r.poDate, status: r.status })) };
      }
      case 'goods-receipt': {
        const where = { ...base, ...(n ? numbered('grNumber', n) : {}), ...(party ? { supplierName: text(party) } : {}) };
        const [rows, total] = await Promise.all([
          this.prisma.goodsReceiptHeader.findMany({ where, orderBy: { createdAt: 'desc' }, take, select: { id: true, grNumber: true, supplierName: true, totalValue: true, grDate: true, status: true, shop: SHOP } }),
          this.prisma.goodsReceiptHeader.count({ where }),
        ]);
        return { total, items: rows.map((r) => ({ kind: 'goods-receipt', id: r.id, number: r.grNumber, party: r.supplierName, shop: r.shop?.shopName, total: num(r.totalValue), due: null, date: r.grDate, status: r.status })) };
      }
      case 'supplier-bill': {
        const where = { ...base, ...(n ? numbered('billNumber', n) : {}), ...(party ? { supplier: { supplierName: text(party) } } : {}) };
        const [rows, total] = await Promise.all([
          this.prisma.supplierBillHeader.findMany({ where, orderBy: { createdAt: 'desc' }, take, select: { id: true, billNumber: true, totalValue: true, billDate: true, status: true, shop: SHOP, supplier: { select: { supplierName: true } } } }),
          this.prisma.supplierBillHeader.count({ where }),
        ]);
        return { total, items: rows.map((r) => ({ kind: 'supplier-bill', id: r.id, number: r.billNumber, party: r.supplier?.supplierName ?? null, shop: r.shop?.shopName, total: num(r.totalValue), due: null, date: r.billDate, status: r.status })) };
      }
      case 'sales-order': {
        const where = { ...base, ...(n ? numbered('soNumber', n) : {}), ...(party ? { customer: { customerName: text(party) } } : {}) };
        const [rows, total] = await Promise.all([
          this.prisma.salesOrderHeader.findMany({ where, orderBy: { createdAt: 'desc' }, take, select: { id: true, soNumber: true, totalValue: true, orderDate: true, status: true, shop: SHOP, customer: { select: { customerName: true } } } }),
          this.prisma.salesOrderHeader.count({ where }),
        ]);
        return { total, items: rows.map((r) => ({ kind: 'sales-order', id: r.id, number: r.soNumber, party: r.customer?.customerName ?? null, shop: r.shop?.shopName, total: num(r.totalValue), due: null, date: r.orderDate, status: r.status })) };
      }
      case 'invoice': {
        const where = {
          ...base,
          // An invoice that is not yet issued, or was voided, is nothing a customer owes.
          ...(request.outstanding ? { status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] } } : {}),
          ...(n ? numbered('invoiceNumber', n) : {}),
          ...(party ? { customer: { customerName: text(party) } } : {}),
        };
        const select = { id: true, invoiceNumber: true, totalValue: true, paidValue: true, creditedValue: true, invoiceDate: true, dueDate: true, status: true, shop: SHOP, customer: { select: { customerName: true } } } as const;
        const [rows, total, sums] = await Promise.all([
          // Outstanding: the oldest due date first, because that is the one to chase.
          this.prisma.invoiceHeader.findMany({ where, orderBy: request.outstanding ? [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }] : { createdAt: 'desc' }, take, select }),
          this.prisma.invoiceHeader.count({ where }),
          request.outstanding ? this.prisma.invoiceHeader.aggregate({ where, _sum: { totalValue: true, paidValue: true, creditedValue: true } }) : Promise.resolve(null),
        ]);
        const dueTotal = sums ? Math.max(0, (num(sums._sum.totalValue) ?? 0) - (num(sums._sum.paidValue) ?? 0) - (num(sums._sum.creditedValue) ?? 0)) : undefined;
        return {
          total,
          ...(dueTotal !== undefined ? { dueTotal } : {}),
          items: rows.map((r) => ({
            kind: 'invoice',
            id: r.id,
            number: r.invoiceNumber,
            party: r.customer?.customerName ?? null,
            shop: r.shop?.shopName,
            total: num(r.totalValue),
            due: Math.max(0, (num(r.totalValue) ?? 0) - (num(r.paidValue) ?? 0) - (num(r.creditedValue) ?? 0)),
            date: r.invoiceDate,
            status: r.status,
          })),
        };
      }
      case 'payment': {
        const where = { ...base, ...(n ? numbered('receiptNumber', n) : {}) };
        const [rows, total] = await Promise.all([
          this.prisma.paymentReceipt.findMany({ where, orderBy: { createdAt: 'desc' }, take, select: { id: true, receiptNumber: true, amount: true, receiptDate: true, reversedAt: true } }),
          this.prisma.paymentReceipt.count({ where }),
        ]);
        return { total, items: rows.map((r) => ({ kind: 'payment', id: r.id, number: r.receiptNumber, party: null, total: num(r.amount), due: null, date: r.receiptDate, status: r.reversedAt ? REVERSED : 'RECEIVED' })) };
      }
    }
  }
}

const rupees = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const reversed = (d: FoundDocument) => (d.status === REVERSED ? 'reversed' : null);

/** "Invoice INV-00042 · Kumar Stores · ₹12,400": the caption under a document, and how a row is read aloud. */
export function documentCaption(d: FoundDocument): string {
  return [`${KIND_LABEL[d.kind]} ${d.number}`, d.party, d.total !== null ? rupees(d.total) : null, reversed(d)].filter(Boolean).join(' · ');
}

/** A row's second line: whether it was reversed, the party, the amount (what is due, for an outstanding invoice) and the date. */
export function rowDescription(d: FoundDocument, outstanding = false): string {
  const amount = outstanding && d.due !== null ? `due ${rupees(d.due)}` : d.total !== null ? rupees(d.total) : null;
  return [reversed(d), d.party, amount, d.date ? day(d.date) : null].filter(Boolean).join(' · ');
}
