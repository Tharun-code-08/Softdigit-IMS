import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, FxRevaluationStatus, GlPartyType, InvoiceStatus, PaymentAllocationDocType, Prisma, SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { isForeignDocument } from '../posting/document-fx';
import { DocumentVoucherService, type VoucherLine } from '../posting/document-voucher.service';
import { type OpenForeignDocument, revalue, revaluationTotals, revaluationVoucherLines, type RevaluationLine } from './fx-revaluation';
import { booksFxSettings, rateFor } from './rate-for';

type Db = PrismaService | Prisma.TransactionClient;
const SOURCE = 'FX_REVALUATION';
const DAY = 86_400_000;
const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
const sum = (rows: { amount: Prisma.Decimal }[]) => rows.reduce((total, r) => total.add(r.amount), ZERO);

/**
 * Exchange rate revaluation (accounting roadmap slice 6.2). On a date, every foreign-currency invoice and bill still
 * open (6.1b, 6.1c: those with a rate) is restated at the company's rate on that date. The difference from what the
 * books carry it at is an unrealized exchange gain or loss, posted that day against the party's Debtors or Creditors
 * and reversed the next day, so receipts and payments keep measuring their realized gain or loss against the document's
 * own rate. Cancelling posts the opposite of both.
 */
@Injectable()
export class FxRevaluationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  /** The revaluations, newest first. */
  list(companyId: string) {
    return this.prisma.fxRevaluation.findMany({
      where: { companyId },
      orderBy: [{ revaluationDate: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      include: { _count: { select: { lines: true } } },
    });
  }

  async get(companyId: string, id: string) {
    const revaluation = await this.prisma.fxRevaluation.findFirst({ where: { id, companyId }, include: { lines: { orderBy: [{ documentType: 'asc' }, { documentNumber: 'asc' }] } } });
    if (!revaluation) throw new NotFoundException('Revaluation not found');
    return revaluation;
  }

  /**
   * What revaluing on a date would post, saving nothing: each open foreign-currency document restated, the totals, the
   * currencies without a usable rate on the date, and any revaluation already posted on it.
   */
  async preview(companyId: string, date?: string) {
    const asOf = await this.asOf(companyId, date);
    const [work, existing] = await Promise.all([
      this.work(this.prisma, companyId, asOf),
      this.prisma.fxRevaluation.findFirst({ where: { companyId, revaluationDate: asOf, status: FxRevaluationStatus.POSTED }, select: { id: true } }),
    ]);
    return { date: iso(asOf), baseCurrency: work.baseCurrency, lines: work.lines, totals: revaluationTotals(work.lines), problems: work.problems, existingId: existing?.id ?? null };
  }

  /** Revalues on a date: the voucher that day and its reversal the next. Refused while one is posted on that date. */
  async post(user: RequestUser, companyId: string, dto: { date?: string; remarks?: string }) {
    const asOf = await this.asOf(companyId, dto.date);
    const id = await this.prisma.$transaction(
      async (tx) => {
        await this.lock(tx, companyId);
        const books = await tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
        if (books?.status !== 'ACTIVE') throw new BadRequestException('Revaluation posts to the books: activate them first');
        const live = await tx.fxRevaluation.findFirst({ where: { companyId, revaluationDate: asOf, status: FxRevaluationStatus.POSTED }, select: { id: true } });
        if (live) throw new ConflictException(`Open foreign-currency documents are already revalued on ${iso(asOf)}; cancel that revaluation to revalue again`);
        const { lines, problems } = await this.work(tx, companyId, asOf);
        if (problems.length) throw new BadRequestException(problems.join(' '));
        if (!lines.length) throw new BadRequestException(`Nothing is open in a foreign currency on ${iso(asOf)}`);
        const totals = revaluationTotals(lines);
        const revaluation = await tx.fxRevaluation.create({
          data: {
            companyId,
            revaluationDate: asOf,
            totalGain: totals.gain,
            totalLoss: totals.loss,
            remarks: dto.remarks?.trim() || null,
            createdById: user.id,
            lines: {
              create: lines.map((l) => ({
                companyId,
                documentType: l.documentType,
                documentId: l.documentId,
                documentNumber: l.documentNumber,
                partyType: l.partyType,
                partyId: l.partyId,
                shopId: l.shopId,
                currency: l.currency,
                openAmount: l.openAmount,
                documentRate: l.documentRate,
                closingRate: l.closingRate,
                carryingValue: l.carryingValue,
                revaluedValue: l.revaluedValue,
                difference: l.difference,
              })),
            },
          },
        });
        const voucherLines = revaluationVoucherLines(lines);
        if (voucherLines.length) {
          const shopId = voucherLines[0].shopId;
          const reference = `FX ${iso(asOf)}`;
          const posted = await this.vouchers.post(tx, {
            shopId,
            sourceType: SOURCE,
            sourceId: revaluation.id,
            sourceEvent: 'POST',
            postingDate: asOf,
            reference,
            description: `Exchange rate revaluation on ${iso(asOf)}: unrealized gain ${totals.gain.toFixed(2)}, loss ${totals.loss.toFixed(2)}`,
            createdById: user.id,
            lines: voucherLines,
          });
          // Undone the next day: receipts and payments then settle against the documents' own rates.
          const reversed = await this.vouchers.reverseOrMirror(tx, {
            shopId,
            sourceType: SOURCE,
            sourceId: revaluation.id,
            originalEvent: 'POST',
            event: 'REVERSE',
            postingDate: new Date(asOf.getTime() + DAY),
            reference,
            description: `Reversal of the exchange rate revaluation on ${iso(asOf)}`,
            createdById: user.id,
            lines: [],
          });
          await tx.fxRevaluation.update({ where: { id: revaluation.id }, data: { voucherId: posted?.voucherId ?? null, reversalVoucherId: reversed?.voucherId ?? null } });
        }
        await this.audit.logTenant(
          user,
          { action: AuditAction.POST, entityType: 'FX_REVALUATION', entityId: revaluation.id, newValues: { date: iso(asOf), documents: lines.length, gain: totals.gain.toFixed(2), loss: totals.loss.toFixed(2) } },
          tx,
        );
        return revaluation.id;
      },
      { timeout: 60_000 },
    );
    return this.get(companyId, id);
  }

  /** Cancels a revaluation: the opposite of its voucher on its date, and of its reversal on the next day. */
  async cancel(user: RequestUser, companyId: string, id: string, dto: { reason: string }) {
    await this.prisma.$transaction(
      async (tx) => {
        await this.lock(tx, companyId);
        const revaluation = await tx.fxRevaluation.findFirst({ where: { id, companyId }, include: { lines: true } });
        if (!revaluation) throw new NotFoundException('Revaluation not found');
        if (revaluation.status === FxRevaluationStatus.CANCELLED) throw new ConflictException('This revaluation is already cancelled');
        const date = iso(revaluation.revaluationDate);
        if (revaluation.voucherId) {
          const lines = revaluationVoucherLines(revaluation.lines.map(storedLine));
          const shopId = lines[0]?.shopId ?? revaluation.lines[0].shopId;
          const common = { shopId, sourceType: SOURCE, sourceId: revaluation.id, reference: `FX ${date}`, createdById: user.id };
          // reverse() undoes a voucher once, and the revaluation's own reversal already took that: these two vouchers
          // cancel the pair out instead.
          await this.vouchers.post(tx, { ...common, sourceEvent: 'CANCEL', postingDate: revaluation.revaluationDate, description: `Exchange rate revaluation on ${date} cancelled: ${dto.reason.trim()}`.slice(0, 500), lines: lines.map(negate) });
          await this.vouchers.post(tx, { ...common, sourceEvent: 'CANCEL_REVERSAL', postingDate: new Date(revaluation.revaluationDate.getTime() + DAY), description: `Its reversal cancelled with it`, lines });
        }
        await tx.fxRevaluation.update({ where: { id }, data: { status: FxRevaluationStatus.CANCELLED, cancelledAt: new Date(), cancelledById: user.id, cancelReason: dto.reason.trim() } });
        await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'FX_REVALUATION', entityId: id, newValues: { cancelled: date, reason: dto.reason.trim() } }, tx);
      },
      { timeout: 60_000 },
    );
    return this.get(companyId, id);
  }

  /** The open foreign-currency documents on a date, restated at the rates the company has for it. */
  private async work(db: Db, companyId: string, asOf: Date) {
    const { baseCurrency } = await booksFxSettings(db, companyId);
    const docs = await this.openForeignDocuments(db, companyId, asOf, baseCurrency);
    const rates = new Map<string, Prisma.Decimal>();
    const problems: string[] = [];
    for (const currency of [...new Set(docs.map((d) => d.currency))].sort()) {
      try {
        rates.set(currency, (await rateFor(db, companyId, currency, asOf)).rate);
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
    const lines: RevaluationLine[] = docs.filter((d) => rates.has(d.currency)).map((d) => revalue(d, rates.get(d.currency)!));
    return { baseCurrency, lines, problems };
  }

  /**
   * Invoices and bills dated on or before the date, not void, in another currency with a rate kept, and something
   * still open on the date: the total less the receipts or payments dated by then. (Foreign-currency documents are
   * settled by those alone: credit notes, returns and payment entries are refused for them.)
   */
  private async openForeignDocuments(db: Db, companyId: string, asOf: Date, base: string): Promise<OpenForeignDocument[]> {
    const [invoices, bills] = await Promise.all([
      db.invoiceHeader.findMany({
        where: { shop: { companyId }, invoiceDate: { lte: asOf }, status: { notIn: [InvoiceStatus.VOID, InvoiceStatus.DRAFT] }, fxRateUsed: { not: null }, NOT: { currency: base } },
        select: { id: true, invoiceNumber: true, customerId: true, shopId: true, currency: true, fxRateUsed: true, totalValue: true, payments: { where: { receiptDate: { lte: asOf }, reversedAt: null }, select: { amount: true } } },
        orderBy: { invoiceNumber: 'asc' },
      }),
      db.supplierBillHeader.findMany({
        where: { shop: { companyId }, billDate: { lte: asOf }, status: { notIn: [SupplierBillStatus.VOID, SupplierBillStatus.DRAFT] }, fxRateUsed: { not: null }, currency: { not: null }, NOT: { currency: base } },
        select: { id: true, billNumber: true, supplierId: true, shopId: true, currency: true, fxRateUsed: true, totalValue: true, payments: { where: { paymentDate: { lte: asOf }, reversedAt: null }, select: { amount: true } } },
        orderBy: { billNumber: 'asc' },
      }),
    ]);
    const docs: OpenForeignDocument[] = [
      ...invoices
        .filter((i) => isForeignDocument(i, base))
        .map((i) => ({
          documentType: PaymentAllocationDocType.INVOICE,
          documentId: i.id,
          documentNumber: i.invoiceNumber,
          partyType: GlPartyType.CUSTOMER,
          partyId: i.customerId,
          shopId: i.shopId,
          currency: i.currency,
          total: i.totalValue,
          settled: sum(i.payments),
          documentRate: i.fxRateUsed!,
        })),
      ...bills
        .filter((b) => isForeignDocument(b, base))
        .map((b) => ({
          documentType: PaymentAllocationDocType.SUPPLIER_BILL,
          documentId: b.id,
          documentNumber: b.billNumber,
          partyType: GlPartyType.SUPPLIER,
          partyId: b.supplierId,
          shopId: b.shopId,
          currency: b.currency!,
          total: b.totalValue,
          settled: sum(b.payments),
          documentRate: b.fxRateUsed!,
        })),
    ];
    return docs.filter((d) => d.total.gt(d.settled));
  }

  /** The revaluation date: the one given (not after today), else today in the company's time zone. */
  private async asOf(companyId: string, date?: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    const today = businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
    if (!date) return today;
    const asOf = dateOnly(date);
    if (asOf.getTime() > today.getTime()) throw new BadRequestException(`A revaluation is dated today (${iso(today)}) or earlier`);
    return asOf;
  }

  /** One revaluation at a time per company. */
  private async lock(tx: Prisma.TransactionClient, companyId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'fx-revaluation:' + companyId}::text))`;
  }
}

/** A stored line back in the shape the voucher builder takes. */
function storedLine(row: {
  documentType: PaymentAllocationDocType;
  documentId: string;
  documentNumber: string;
  partyType: GlPartyType;
  partyId: string;
  shopId: string;
  currency: string;
  openAmount: Prisma.Decimal;
  documentRate: Prisma.Decimal;
  closingRate: Prisma.Decimal;
  carryingValue: Prisma.Decimal;
  revaluedValue: Prisma.Decimal;
  difference: Prisma.Decimal;
}): RevaluationLine {
  return { ...row, total: row.openAmount, settled: ZERO };
}

const negate = (line: VoucherLine): VoucherLine => ({ ...line, amount: line.amount.neg() });
