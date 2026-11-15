import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, InvoiceKind, InvoiceStatus, Prisma } from '@prisma/client';
import { baseCurrencyFor } from '../../../common/utils/base-currency';
import { baseCurrencyInvoiceWhere, isForeignDocument } from '../posting/document-fx';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { invoiceOpenBalance } from '../../../common/utils/invoice-balance';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { CreateInvoiceDto } from '../../invoices/dto/create-invoice.dto';
import { InvoicesService } from '../../invoices/invoices.service';
import { quoteLateFee, type LateFeeSettings } from './late-fee-rules';

const MAX_PREVIEW = 500;
const OPEN = [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const lastCharge = { lateFeeCharges: { orderBy: { chargedOn: 'desc' }, take: 1, select: { id: true, chargedOn: true } } } satisfies Prisma.InvoiceHeaderInclude;

type Settings = LateFeeSettings & { gstRate: Prisma.Decimal };
export type LateFeeResult = {
  invoiceId: string;
  invoiceNumber: string | null;
  status: 'CHARGED' | 'SKIPPED' | 'FAILED';
  detail: string | null;
  debitNoteId?: string;
  debitNoteNumber?: string;
  fee?: string;
  total?: string;
};

/**
 * Late fees (dunning fees): an overdue invoice is charged a fixed fee plus
 * yearly interest on what is open, as a debit note against it with GST. An
 * invoice is charged at most once every 30 days; the charge is recorded in the
 * debit note's own transaction, keyed on the charge before it, so two charges
 * racing for the same invoice cannot both land.
 */
@Injectable()
export class LateFeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
  ) {}

  /** Overdue invoices and the late fee each would be charged today (or why not). */
  async preview(user: RequestUser, companyId: string, shopId?: string) {
    if (shopId) assertShopScope(user, shopId);
    const [settings, today] = await Promise.all([this.settings(companyId), this.today(companyId)]);
    const invoices = await this.prisma.invoiceHeader.findMany({
      // Foreign-currency invoices are left out: the fee is a base-currency debit note.
      where: { shop: { companyId }, shopId, kind: InvoiceKind.INVOICE, status: { in: OPEN }, dueDate: { lt: today }, ...baseCurrencyInvoiceWhere(await baseCurrencyFor(this.prisma, companyId)) },
      orderBy: [{ dueDate: 'asc' }, { invoiceNumber: 'asc' }],
      take: MAX_PREVIEW,
      include: { customer: { select: { customerName: true } }, ...lastCharge },
    });
    return {
      today: iso(today),
      settings: { fixed: new Prisma.Decimal(settings.fixed).toFixed(2), annualPercent: new Prisma.Decimal(settings.annualPercent).toFixed(2), graceDays: settings.graceDays, gstRate: settings.gstRate.toFixed(2) },
      rows: invoices.map((invoice) => {
        const open = invoiceOpenBalance(invoice);
        const last = invoice.lateFeeCharges[0] ?? null;
        const quote = quoteLateFee({ open, dueDate: invoice.dueDate, lastChargedOn: last?.chargedOn ?? null, today, settings });
        return {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          customerName: invoice.customer.customerName,
          dueDate: invoice.dueDate ? iso(invoice.dueDate) : null,
          open: open.toFixed(2),
          daysOverdue: quote.daysOverdue,
          lastChargedOn: last ? iso(last.chargedOn) : null,
          eligible: quote.eligible,
          reason: quote.reason,
          fee: quote.fee.toFixed(2),
        };
      }),
    };
  }

  /** Charge the late fee on each invoice named that is due one; each outcome is returned. */
  async charge(user: RequestUser, companyId: string, invoiceIds: string[]) {
    const [settings, today] = await Promise.all([this.settings(companyId), this.today(companyId)]);
    const results: LateFeeResult[] = [];
    for (const invoiceId of [...new Set(invoiceIds)]) {
      try {
        results.push(await this.chargeOne(user, companyId, settings, today, invoiceId));
      } catch (error) {
        const raced = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
        results.push({
          invoiceId,
          invoiceNumber: null,
          status: raced ? 'SKIPPED' : 'FAILED',
          detail: raced ? 'Charged meanwhile' : error instanceof Error ? error.message.slice(0, 300) : String(error),
        });
      }
    }
    const count = (status: LateFeeResult['status']) => results.filter((r) => r.status === status).length;
    return { charged: count('CHARGED'), skipped: count('SKIPPED'), failed: count('FAILED'), results };
  }

  /** Late fees charged, newest first. */
  async list(companyId: string, invoiceId?: string) {
    const rows = await this.prisma.lateFeeCharge.findMany({
      where: { companyId, invoiceId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        invoice: { select: { invoiceNumber: true, customer: { select: { customerName: true } } } },
        debitNote: { select: { invoiceNumber: true, totalValue: true, status: true } },
      },
    });
    return rows.map(({ invoice, debitNote, ...r }) => ({
      id: r.id,
      invoiceId: r.invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      customerName: invoice.customer.customerName,
      debitNoteId: r.debitNoteId,
      debitNoteNumber: debitNote.invoiceNumber,
      debitNoteStatus: debitNote.status,
      chargedOn: iso(r.chargedOn),
      daysOverdue: r.daysOverdue,
      openAmount: r.openAmount.toFixed(2),
      fee: r.feeAmount.toFixed(2),
      total: debitNote.totalValue.toFixed(2),
    }));
  }

  // ---------------------------------------------------------------- internals

  private async chargeOne(user: RequestUser, companyId: string, settings: Settings, today: Date, invoiceId: string): Promise<LateFeeResult> {
    const invoice = await this.prisma.invoiceHeader.findFirst({ where: { id: invoiceId, shop: { companyId } }, include: lastCharge });
    if (invoice && isForeignDocument(invoice, await baseCurrencyFor(this.prisma, companyId))) throw new BadRequestException(`Invoice ${invoice.invoiceNumber} is in ${invoice.currency}; late fees are charged on base-currency invoices only`);
    if (!invoice) throw new NotFoundException('Invoice not found');
    assertShopScope(user, invoice.shopId);
    const skip = (detail: string): LateFeeResult => ({ invoiceId, invoiceNumber: invoice.invoiceNumber, status: 'SKIPPED', detail });
    if (invoice.kind !== InvoiceKind.INVOICE) return skip('Late fees are charged on invoices, not debit notes');
    if (!OPEN.includes(invoice.status as (typeof OPEN)[number])) return skip(`The invoice is ${invoice.status.toLowerCase().replace('_', ' ')}`);

    const open = invoiceOpenBalance(invoice);
    const last = invoice.lateFeeCharges[0] ?? null;
    const quote = quoteLateFee({ open, dueDate: invoice.dueDate, lastChargedOn: last?.chargedOn ?? null, today, settings });
    if (!quote.eligible) return skip(quote.reason ?? 'Not due a late fee');

    const description = `Late payment charge on ${invoice.invoiceNumber}: ${quote.daysOverdue} days overdue`;
    const dto = {
      customerId: invoice.customerId,
      shopId: invoice.shopId,
      kind: InvoiceKind.DEBIT_NOTE,
      againstInvoiceId: invoice.id,
      invoiceDate: iso(today),
      dueDate: iso(today),
      items: [{ description, quantity: 1, unitPrice: quote.fee.toNumber(), gstRate: settings.gstRate.toNumber() }],
      remarks: description,
    } as CreateInvoiceDto;
    // The fee is on money already owed, so the customer's credit limit does not stop it.
    const debitNote = await this.invoices.create(user, dto, {
      skipCreditLimit: true,
      afterCreate: async (tx, note) => {
        await tx.lateFeeCharge.create({
          data: {
            companyId,
            invoiceId: invoice.id,
            debitNoteId: note.id,
            chargeKey: `${invoice.id}:${last?.id ?? 'first'}`,
            daysOverdue: quote.daysOverdue,
            openAmount: open,
            interestFrom: quote.interestFrom!,
            chargedOn: today,
            feeAmount: quote.fee,
            createdById: user.id,
          },
        });
      },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'LATE_FEE',
      entityId: debitNote.id,
      newValues: { invoiceId: invoice.id, debitNote: debitNote.invoiceNumber, fee: quote.fee.toFixed(2), daysOverdue: quote.daysOverdue },
    });
    return {
      invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      status: 'CHARGED',
      detail: null,
      debitNoteId: debitNote.id,
      debitNoteNumber: debitNote.invoiceNumber,
      fee: quote.fee.toFixed(2),
      total: debitNote.totalValue.toFixed(2),
    };
  }

  private async settings(companyId: string): Promise<Settings> {
    const s = await this.prisma.accountingSettings.findUnique({
      where: { companyId },
      select: { lateFeeFixed: true, lateFeeAnnualPercent: true, lateFeeGraceDays: true, lateFeeGstRate: true },
    });
    if (!s) throw new BadRequestException('Set up the books first');
    return { fixed: s.lateFeeFixed, annualPercent: s.lateFeeAnnualPercent, graceDays: s.lateFeeGraceDays, gstRate: s.lateFeeGstRate };
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
