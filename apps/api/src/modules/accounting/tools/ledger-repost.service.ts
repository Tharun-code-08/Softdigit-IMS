import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CreditNoteStatus, GlPartyType, InvoiceStatus, LedgerRepostKind, Prisma, SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { billVoucherLines } from '../../supplier-bills/supplier-bill-lines';
import { LedgerPostingService, toLedgerHttpError } from '../ledger/ledger-posting.service';
import { DocumentVoucherService, REPOST_PREFIX, type ResolvedLine, type VoucherLine } from '../posting/document-voucher.service';
import { creditNoteLines, invoiceGst, invoiceLines, receiptLines } from '../posting/sales-lines';
import { templateAccounts } from '../tax/document-tax';

const iso = (d: Date) => d.toISOString().slice(0, 10);

export const REPOST_TYPES = ['INVOICE', 'PAYMENT_RECEIPT', 'SUPPLIER_BILL', 'SUPPLIER_PAYMENT', 'CREDIT_NOTE'] as const;
export type RepostType = (typeof REPOST_TYPES)[number];
const TYPE_WORD: Record<RepostType, string> = { INVOICE: 'invoice', PAYMENT_RECEIPT: 'receipt', SUPPLIER_BILL: 'supplier bill', SUPPLIER_PAYMENT: 'supplier payment', CREDIT_NOTE: 'credit note' };

/** What a repost needs from a document: who it is, why it cannot be reposted (if so), and how it posts today. */
type Loaded = {
  type: RepostType;
  id: string;
  number: string;
  date: Date;
  shopId: string;
  description: string;
  problem: string | null;
  lines: () => Promise<VoucherLine[]>;
};

export type RepostLine = { account: { id: string; code: string; name: string }; shop: string | null; party: string | null; debit: string; credit: string };

/**
 * Reposting (accounting roadmap 8.2b). A document's voucher posted again with the books' current accounts (a mode of
 * payment pointed at another bank, a tax template's accounts changed, a default account replaced): the voucher that
 * stands is reversed and a new one posted, both on the document's own date, so the period it belongs to shows the
 * correction. A document with no voucher at all (8.2a names them) gets its first one the same way.
 *
 * The lines are built by the same functions the documents post with. Kept to documents in the base currency whose
 * voucher depends on nothing but themselves: invoices and debit notes (without service periods), receipts, supplier
 * bills (without service periods), supplier payments and credit notes made without a return.
 */
@Injectable()
export class LedgerRepostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vouchers: DocumentVoucherService,
    private readonly ledger: LedgerPostingService,
  ) {}

  async history(companyId: string, take = 50) {
    const rows = await this.prisma.ledgerRepost.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(take, 1), 200) });
    return rows.map((r) => ({ id: r.id, kind: r.kind, documentType: r.documentType, documentId: r.documentId, documentNumber: r.documentNumber, documentDate: iso(r.documentDate), reason: r.reason, at: r.createdAt, by: r.createdById }));
  }

  /** What the document's voucher is now, what it would be, and whether it can be reposted. Posts nothing. */
  async preview(companyId: string, query: { documentType: RepostType; documentId?: string; number?: string }) {
    return this.prisma.$transaction(async (tx) => {
      const doc = await this.load(tx, companyId, query);
      const live = await this.liveVoucher(tx, companyId, doc);
      const current = live ? await this.voucherLines(tx, companyId, live.id) : [];
      let proposed: RepostLine[] = [];
      let problem = doc.problem;
      if (!problem) {
        const resolved = await this.vouchers.resolveLines(tx, companyId, await doc.lines(), `${doc.type} ${doc.number}`);
        proposed = await this.describe(tx, companyId, resolved);
        if (!proposed.length) problem = 'It posts nothing (every line comes to nil)';
        else if (live && sameLines(current, proposed)) problem = 'its voucher already posts exactly this, so nothing would change';
      }
      return {
        document: { type: doc.type, id: doc.id, number: doc.number, date: iso(doc.date), description: doc.description },
        kind: live ? LedgerRepostKind.REPOSTED : LedgerRepostKind.POSTED_MISSING,
        current,
        proposed,
        canRepost: problem === null,
        problem,
      };
    });
  }

  /** Reverses the voucher that stands (if any) and posts the document's voucher afresh, on its date. */
  async repost(user: RequestUser, companyId: string, input: { documentType: RepostType; documentId?: string; number?: string; reason: string }) {
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException('Give a reason of at least 3 characters');
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const doc = await this.load(tx, companyId, input);
          // One repost of a document at a time.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'repost:' + doc.id}::text))`;
          if (doc.problem) throw new ConflictException(`${doc.number} cannot be reposted: ${doc.problem}`);
          const live = await this.liveVoucher(tx, companyId, doc);
          const resolved = await this.vouchers.resolveLines(tx, companyId, await doc.lines(), `${doc.type} ${doc.number}`);
          if (!resolved.length) throw new ConflictException(`${doc.number} posts nothing (every line comes to nil)`);
          if (live && sameLines(await this.voucherLines(tx, companyId, live.id), await this.describe(tx, companyId, resolved))) {
            throw new ConflictException(`${doc.number}'s voucher already posts exactly this: nothing would change`);
          }
          let event = 'POST';
          if (live) {
            await this.ledger.reverse(tx, { companyId, voucherId: live.id, postingDate: doc.date, description: `${doc.description}: reversed to repost (${reason})`.slice(0, 500), createdById: user.id });
            const reposts = await tx.glVoucher.count({ where: { companyId, sourceType: doc.type, sourceId: doc.id, sourceEvent: { startsWith: REPOST_PREFIX } } });
            event = `${REPOST_PREFIX}${reposts + 1}`;
          }
          const posted = await this.vouchers.post(tx, {
            shopId: doc.shopId,
            sourceType: doc.type,
            sourceId: doc.id,
            sourceEvent: event,
            postingDate: doc.date,
            reference: doc.number,
            description: live ? `${doc.description} (reposted: ${reason})`.slice(0, 500) : doc.description,
            createdById: user.id,
            lines: () => doc.lines(),
          });
          if (!posted) throw new ConflictException('The books are not active');
          const record = await tx.ledgerRepost.create({
            data: {
              companyId,
              kind: live ? LedgerRepostKind.REPOSTED : LedgerRepostKind.POSTED_MISSING,
              documentType: doc.type,
              documentId: doc.id,
              documentNumber: doc.number,
              documentDate: doc.date,
              reversedVoucherId: live?.id ?? null,
              voucherId: posted.voucherId,
              reason,
              createdById: user.id,
            },
          });
          await this.audit.logTenant(
            user,
            { action: AuditAction.POST, entityType: 'LEDGER_REPOST', entityId: record.id, newValues: { kind: record.kind, documentType: doc.type, documentNumber: doc.number, reversedVoucherId: live?.id ?? null, voucherId: posted.voucherId, reason } },
            tx,
          );
          return { id: record.id, kind: record.kind, documentType: doc.type, documentId: doc.id, documentNumber: doc.number, documentDate: iso(doc.date), voucherId: posted.voucherId, reversedVoucherId: live?.id ?? null };
        },
        { timeout: 20_000, maxWait: 10_000 },
      );
    } catch (error) {
      // A locked period, a date before the books start or a frozen account: the voucher cannot be posted on its date.
      throw toLedgerHttpError(error);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** The voucher that stands for the document: its latest repost not reversed, else its original if not reversed. */
  private async liveVoucher(tx: Prisma.TransactionClient, companyId: string, doc: Loaded) {
    const vouchers = await tx.glVoucher.findMany({
      where: { companyId, sourceType: doc.type, sourceId: doc.id, OR: [{ sourceEvent: 'POST' }, { sourceEvent: { startsWith: REPOST_PREFIX } }], reversesVoucherId: null, reversal: { is: null } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, sourceEvent: true },
      take: 1,
    });
    return vouchers[0] ?? null;
  }

  private async voucherLines(tx: Prisma.TransactionClient, companyId: string, voucherId: string): Promise<RepostLine[]> {
    const entries = await tx.glEntry.findMany({ where: { companyId, voucherId }, select: { accountId: true, shopId: true, partyType: true, partyId: true, debit: true, credit: true } });
    return this.describe(
      tx,
      companyId,
      entries.map((e) => ({ accountId: e.accountId, shopId: e.shopId ?? '', partyType: e.partyType, partyId: e.partyId, amount: new Prisma.Decimal(e.debit).sub(e.credit) })),
    );
  }

  /** Lines with their account, shop and party named, netted per account, shop and party, in account-code order. */
  private async describe(tx: Prisma.TransactionClient, companyId: string, lines: Pick<ResolvedLine, 'accountId' | 'shopId' | 'partyType' | 'partyId' | 'amount'>[]): Promise<RepostLine[]> {
    const net = new Map<string, (typeof lines)[number]>();
    for (const l of lines) {
      const key = `${l.accountId}:${l.shopId}:${l.partyType ?? ''}:${l.partyId ?? ''}`;
      const cur = net.get(key);
      net.set(key, cur ? { ...cur, amount: cur.amount.add(l.amount) } : { ...l, amount: new Prisma.Decimal(l.amount) });
    }
    const kept = [...net.values()].filter((l) => !l.amount.eq(0));
    const [accounts, shops, customers, suppliers] = await Promise.all([
      tx.glAccount.findMany({ where: { companyId, id: { in: kept.map((l) => l.accountId) } }, select: { id: true, code: true, name: true } }),
      tx.shop.findMany({ where: { companyId, id: { in: kept.map((l) => l.shopId).filter(Boolean) } }, select: { id: true, shopName: true } }),
      tx.customer.findMany({ where: { id: { in: kept.filter((l) => l.partyType === GlPartyType.CUSTOMER).map((l) => l.partyId!) } }, select: { id: true, customerName: true } }),
      tx.supplier.findMany({ where: { id: { in: kept.filter((l) => l.partyType === GlPartyType.SUPPLIER).map((l) => l.partyId!) } }, select: { id: true, supplierName: true } }),
    ]);
    const account = new Map(accounts.map((a) => [a.id, a]));
    const shop = new Map(shops.map((s) => [s.id, s.shopName]));
    const party = new Map([...customers.map((c) => [c.id, c.customerName] as const), ...suppliers.map((s) => [s.id, s.supplierName] as const)]);
    return kept
      .map((l) => ({
        account: account.get(l.accountId) ?? { id: l.accountId, code: '?', name: 'Unknown account' },
        shop: l.shopId ? (shop.get(l.shopId) ?? null) : null,
        party: l.partyId ? (party.get(l.partyId) ?? null) : null,
        debit: l.amount.gt(0) ? l.amount.toFixed(2) : '0.00',
        credit: l.amount.lt(0) ? l.amount.neg().toFixed(2) : '0.00',
      }))
      .sort((a, b) => a.account.code.localeCompare(b.account.code, undefined, { numeric: true }) || (a.shop ?? '').localeCompare(b.shop ?? '') || (a.party ?? '').localeCompare(b.party ?? ''));
  }

  /** The document, why it cannot be reposted (if so), and its lines as it posts them today. */
  private async load(tx: Prisma.TransactionClient, companyId: string, query: { documentType: RepostType; documentId?: string; number?: string }): Promise<Loaded> {
    if (!query.documentId && !query.number?.trim()) throw new BadRequestException('Give the document or its number');
    const which = <T extends object>(idField: T, numberField: T) => (query.documentId ? idField : numberField);
    const notFound = () => new NotFoundException(`No ${TYPE_WORD[query.documentType]} ${query.number?.trim() ?? ''} in this company`.replace(/\s+in/, ' in'));
    const base = await baseCurrencyOf(tx, companyId);

    if (query.documentType === 'INVOICE') {
      const invoice = await tx.invoiceHeader.findFirst({
        where: { shop: { companyId }, ...which({ id: query.documentId }, { invoiceNumber: query.number?.trim() }) },
        include: { items: { select: { serviceStartDate: true } }, customer: { select: { customerName: true } } },
      });
      if (!invoice) throw notFound();
      const problem =
        invoice.status === InvoiceStatus.DRAFT || invoice.status === InvoiceStatus.VOID
          ? `it is ${invoice.status.toLowerCase()}`
          : invoice.isOpening
            ? 'it is an opening invoice from the previous system, posted against Temporary Opening'
            : isForeign(invoice, base)
            ? `it is in ${invoice.currency}; foreign-currency documents are not reposted here`
            : invoice.items.some((i) => i.serviceStartDate)
              ? 'its revenue is deferred over a service period'
              : null;
      return {
        type: 'INVOICE',
        id: invoice.id,
        number: invoice.invoiceNumber,
        date: invoice.invoiceDate,
        shopId: invoice.shopId,
        description: `${invoice.kind === 'DEBIT_NOTE' ? 'Debit note' : 'Invoice'} ${invoice.invoiceNumber}`,
        problem,
        lines: async () => invoiceLines(invoice, await invoiceGst(tx, invoice), await templateAccounts(tx, invoice.taxTemplateId)),
      };
    }

    if (query.documentType === 'PAYMENT_RECEIPT') {
      const receipt = await tx.paymentReceipt.findFirst({
        where: { shop: { companyId }, ...which({ id: query.documentId }, { receiptNumber: query.number?.trim() }) },
        include: { invoice: { select: { invoiceNumber: true, customerId: true, currency: true, fxRateUsed: true, customer: { select: { customerName: true } } } } },
      });
      if (!receipt) throw notFound();
      const receivedInto = await this.vouchers.cashOrBankAccount(tx, receipt.shopId, receipt.method);
      const problem = receipt.paymentEntryId
        ? 'it was made through a payment entry, which posts it'
        : receipt.reversedAt
          ? 'it was reversed'
          : isForeign(receipt.invoice, base) || receipt.fxRateUsed
            ? 'it settles a foreign-currency invoice; those are not reposted here'
            : !receivedInto
              ? 'the books have no cash or bank account for its method'
              : null;
      return {
        type: 'PAYMENT_RECEIPT',
        id: receipt.id,
        number: receipt.receiptNumber,
        date: receipt.receiptDate,
        shopId: receipt.shopId,
        description: `Receipt ${receipt.receiptNumber} from ${receipt.invoice.customer.customerName} for ${receipt.invoice.invoiceNumber}`,
        problem,
        lines: async () => receiptLines(receipt, receipt.invoice.customerId, receivedInto!),
      };
    }

    if (query.documentType === 'SUPPLIER_BILL') {
      const bill = await tx.supplierBillHeader.findFirst({
        where: { shop: { companyId }, ...which({ id: query.documentId }, { billNumber: query.number?.trim() }) },
        include: { supplier: true, purchaseOrder: true, goodsReceipt: true, items: { include: { product: true } } },
      });
      if (!bill) throw notFound();
      const problem =
        bill.status === SupplierBillStatus.DRAFT || bill.status === SupplierBillStatus.VOID
          ? `it is ${bill.status.toLowerCase()}`
          : bill.isOpening
            ? 'it is an opening bill from the previous system, posted against Temporary Opening'
            : bill.fxRateUsed
            ? `it is in ${bill.currency}; foreign-currency documents are not reposted here`
            : bill.items.some((i) => i.serviceStartDate)
              ? 'its expense is deferred over a service period'
              : null;
      return {
        type: 'SUPPLIER_BILL',
        id: bill.id,
        number: bill.billNumber,
        date: bill.billDate,
        shopId: bill.shopId,
        description: `Supplier bill ${bill.billNumber} from ${bill.supplier.supplierName}`,
        problem,
        lines: async () => {
          const section = bill.tdsSectionId ? await tx.tdsSection.findUnique({ where: { id: bill.tdsSectionId }, select: { accountId: true } }) : null;
          return billVoucherLines(bill, await templateAccounts(tx, bill.taxTemplateId), section?.accountId);
        },
      };
    }

    if (query.documentType === 'SUPPLIER_PAYMENT') {
      const payment = await tx.supplierPayment.findFirst({
        where: { shop: { companyId }, ...which({ id: query.documentId }, { paymentNumber: query.number?.trim() }) },
        include: { supplierBill: { select: { billNumber: true, supplierId: true, fxRateUsed: true, supplier: { select: { supplierName: true } } } } },
      });
      if (!payment) throw notFound();
      const paidFrom = await this.vouchers.cashOrBankAccount(tx, payment.shopId, payment.method);
      const problem = payment.paymentEntryId
        ? 'it was made through a payment entry, which posts it'
        : payment.reversedAt
          ? 'it was reversed'
          : payment.supplierBill.fxRateUsed || payment.fxRateUsed
            ? 'it pays a foreign-currency bill; those are not reposted here'
            : !paidFrom
              ? 'the books have no cash or bank account for its method'
              : null;
      return {
        type: 'SUPPLIER_PAYMENT',
        id: payment.id,
        number: payment.paymentNumber,
        date: payment.paymentDate,
        shopId: payment.shopId,
        description: `Payment ${payment.paymentNumber} to ${payment.supplierBill.supplier.supplierName} for ${payment.supplierBill.billNumber}`,
        problem,
        lines: async () => [
          { key: 'creditors', shopId: payment.shopId, amount: new Prisma.Decimal(payment.amount), partyType: GlPartyType.SUPPLIER, partyId: payment.supplierBill.supplierId },
          { ...paidFrom!, shopId: payment.shopId, amount: new Prisma.Decimal(payment.amount).neg() },
        ],
      };
    }

    const note = await tx.creditNote.findFirst({ where: { shop: { companyId }, ...which({ id: query.documentId }, { creditNumber: query.number?.trim() }) }, include: { customer: { select: { customerName: true } } } });
    if (!note) throw notFound();
    const problem =
      note.status === CreditNoteStatus.DRAFT || note.status === CreditNoteStatus.VOID
        ? `it is ${note.status.toLowerCase()}`
        : note.returnId
          ? "it goes with a customer return, whose voucher is the return's"
          : null;
    return {
      type: 'CREDIT_NOTE',
      id: note.id,
      number: note.creditNumber,
      date: note.creditDate,
      shopId: note.shopId,
      description: `Credit note ${note.creditNumber} for ${note.customer.customerName}`,
      problem,
      lines: async () => creditNoteLines(note, await templateAccounts(tx, note.taxTemplateId)),
    };
  }
}

async function baseCurrencyOf(tx: Prisma.TransactionClient, companyId: string): Promise<string> {
  const settings = await tx.accountingSettings.findUnique({ where: { companyId }, select: { baseCurrency: true } });
  return settings?.baseCurrency ?? 'INR';
}

/** A document in another currency: it keeps a rate and says a currency other than the base. */
const isForeign = (doc: { currency?: string | null; fxRateUsed?: Prisma.Decimal | null }, base: string) => Boolean(doc.fxRateUsed && doc.currency && doc.currency !== base);

/** Whether two sets of lines post the same: account, shop, party, debit and credit, in any order. */
export function sameLines(a: RepostLine[], b: RepostLine[]): boolean {
  const key = (l: RepostLine) => `${l.account.id}|${l.shop ?? ''}|${l.party ?? ''}|${l.debit}|${l.credit}`;
  if (a.length !== b.length) return false;
  const left = a.map(key).sort();
  const right = b.map(key).sort();
  return left.every((k, i) => k === right[i]);
}

