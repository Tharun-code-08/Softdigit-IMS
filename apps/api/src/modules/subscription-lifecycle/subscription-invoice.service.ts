import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { BillingCycle, Prisma, SubscriptionPlan, type SubscriptionInvoice } from '@prisma/client';
import { isIntraStateSupply, splitGst } from '../../common/plans/billing-quote';
import { legacyOrderAmountPaise, type BillingInterval, type PlanId } from '../../common/plans/plan-config';
import {
  buildSubscriptionInvoicePdfHtml,
  subscriptionInvoicePdfFilename,
} from '../../common/pdf/builders/subscription-invoice.builder';
import { renderHtmlToPdfBuffer } from '../../common/pdf/html-to-pdf.service';
import { PrismaService } from '../../prisma/prisma.service';
import { invoiceNumberParts, sellerDetails, type InvoiceKind } from './seller';

@Injectable()
export class SubscriptionInvoiceService {
  private readonly logger = new Logger(SubscriptionInvoiceService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * The next platform-wide number, SINV-YYYYMM-NNNNN by default (or SDI/26-27/NNNNNN per financial year when
   * SUBSCRIPTION_INVOICE_NUMBERING=fy; credit notes have their own SCN series). Taken from a counter row with one
   * atomic upsert, so it is unique across tenants (a read of subscription_invoices would see only the current tenant's
   * rows under RLS) and concurrent callers cannot get the same number. Call inside the transaction that creates the
   * invoice, so a rolled-back invoice also rolls back its number.
   */
  async nextInvoiceNumber(
    issuedAt = new Date(),
    db: Pick<Prisma.TransactionClient, '$queryRaw'> = this.prisma,
    kind: InvoiceKind = 'INVOICE',
  ): Promise<string> {
    const { prefix, pad } = invoiceNumberParts(kind, issuedAt, sellerDetails().numbering);
    const [row] = await db.$queryRaw<{ last_seq: number }[]>`
      INSERT INTO subscription_invoice_counters (prefix, last_seq, updated_at)
      VALUES (${prefix}, 1, now())
      ON CONFLICT (prefix) DO UPDATE SET last_seq = subscription_invoice_counters.last_seq + 1, updated_at = now()
      RETURNING last_seq`;
    return `${prefix}${String(Number(row.last_seq)).padStart(pad, '0')}`;
  }

  async createInvoice(args: {
    companyId: string;
    plan: SubscriptionPlan;
    billingCycle: BillingCycle;
    /** The price before GST. */
    amountPaise: number;
    taxPaise?: number;
    gstPercent?: number;
    paymentId?: string;
    /** The buyer: gstNumber is their GSTIN, stateCode their GST state (the place of supply). */
    billingAddress?: { companyName?: string; address?: string; gstNumber?: string; stateCode?: string };
    periodStartsAt?: Date | null;
    periodEndsAt?: Date | null;
    issuedAt?: Date;
    /** Legacy backfill: only create when the company has no invoice yet. */
    onlyIfNone?: boolean;
  }) {
    const taxPaise = args.taxPaise ?? 0;
    const totalPaise = args.amountPaise + taxPaise;
    const issuedAt = args.issuedAt ?? new Date();
    const seller = sellerDetails();
    // CGST + SGST inside the seller's state, IGST outside it: the same total either way.
    const split = splitGst(taxPaise, isIntraStateSupply(seller.stateCode, args.billingAddress?.stateCode));

    return this.prisma.$transaction(async (tx) => {
      // One invoice per payment: the activation hook and the list backfill can
      // both try to invoice the same payment at once.
      if (args.paymentId) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sinv-pay:${args.paymentId}`}::text))`;
        const payment = await tx.subscriptionPayment.findUnique({
          where: { id: args.paymentId },
          select: { invoiceId: true },
        });
        if (payment?.invoiceId) {
          const existing = await tx.subscriptionInvoice.findUnique({ where: { id: payment.invoiceId } });
          if (existing) return existing;
        }
      }
      if (args.onlyIfNone) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sinv-legacy:${args.companyId}`}::text))`;
        const first = await tx.subscriptionInvoice.findFirst({ where: { companyId: args.companyId } });
        if (first) return first;
      }
      // The counter row lock serialises numbering; no table-wide advisory lock is needed.
      const invoiceNumber = await this.nextInvoiceNumber(issuedAt, tx);
      const invoice = await tx.subscriptionInvoice.create({
        data: {
          invoiceNumber,
          companyId: args.companyId,
          plan: args.plan,
          billingCycle: args.billingCycle,
          amountPaise: args.amountPaise,
          taxPaise,
          totalPaise,
          cgstPaise: split.cgstPaise,
          sgstPaise: split.sgstPaise,
          igstPaise: split.igstPaise,
          gstPercent: Math.round(args.gstPercent ?? 0),
          placeOfSupply: args.billingAddress?.stateCode ?? null,
          sacCode: seller.sacCode,
          sellerGstin: seller.gstin,
          periodStartsAt: args.periodStartsAt ?? null,
          periodEndsAt: args.periodEndsAt ?? null,
          // The buyer's GSTIN; the platform's own GSTIN belongs in the seller block.
          gstNumber: args.billingAddress?.gstNumber ?? null,
          billingAddressSnapshot: args.billingAddress ?? undefined,
          issuedAt,
        },
      });

      if (args.paymentId) {
        await tx.subscriptionPayment.update({
          where: { id: args.paymentId },
          data: { invoiceId: invoice.id },
        });
      }

      return invoice;
    });
  }

  /**
   * A credit note for a refund: its own number (SCN series), pointing at the invoice it reduces, with the GST of the
   * refund split the same way as on the invoice. The credit notes of an invoice never add up to more than the invoice.
   */
  async createCreditNote(args: { original: SubscriptionInvoice; amountPaise: number; taxPaise: number; issuedAt?: Date; reason?: string | null }, db?: Prisma.TransactionClient) {
    const { original } = args;
    const issuedAt = args.issuedAt ?? new Date();
    const totalPaise = args.amountPaise + args.taxPaise;
    if (!(args.amountPaise >= 0) || !(args.taxPaise >= 0) || !(totalPaise > 0)) throw new BadRequestException('Nothing to credit.');
    const seller = sellerDetails();
    const snapshot = original.billingAddressSnapshot as { stateCode?: string } | null;
    const split = splitGst(args.taxPaise, isIntraStateSupply(seller.stateCode, snapshot?.stateCode ?? original.placeOfSupply));

    // Inside the caller's transaction when given one (the Control Center's run-once), else in its own.
    const work = async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sinv-credit:${original.id}`}::text))`;
      const credited = await tx.subscriptionInvoice.aggregate({
        where: { relatedInvoiceId: original.id, documentType: 'CREDIT_NOTE' },
        _sum: { totalPaise: true },
      });
      if ((credited._sum.totalPaise ?? 0) + totalPaise > original.totalPaise) {
        throw new BadRequestException('The credit notes for this invoice would add up to more than the invoice.');
      }
      const invoiceNumber = await this.nextInvoiceNumber(issuedAt, tx, 'CREDIT_NOTE');
      return tx.subscriptionInvoice.create({
        data: {
          invoiceNumber,
          companyId: original.companyId,
          plan: original.plan,
          billingCycle: original.billingCycle,
          amountPaise: args.amountPaise,
          taxPaise: args.taxPaise,
          totalPaise,
          documentType: 'CREDIT_NOTE',
          relatedInvoiceId: original.id,
          cgstPaise: split.cgstPaise,
          sgstPaise: split.sgstPaise,
          igstPaise: split.igstPaise,
          gstPercent: original.gstPercent,
          placeOfSupply: original.placeOfSupply,
          sacCode: original.sacCode,
          sellerGstin: original.sellerGstin,
          gstNumber: original.gstNumber,
          billingAddressSnapshot: original.billingAddressSnapshot ?? undefined,
          periodStartsAt: original.periodStartsAt,
          periodEndsAt: original.periodEndsAt,
          reason: args.reason?.trim() || null,
          issuedAt,
        },
      });
    };
    return db ? work(db) : this.prisma.$transaction(work);
  }

  /** Create invoices for paid subscription payments (and legacy paid plans) missing invoice rows. */
  async backfillInvoicesForCompany(companyId: string): Promise<number> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: {
        companyName: true,
        address: true,
        subscriptionPlan: true,
        billingCycle: true,
        paidActivatedAt: true,
        createdAt: true,
        complimentary: true,
      },
    });
    if (!company) return 0;

    const billingAddress = {
      companyName: company.companyName,
      address: company.address ?? undefined,
    };

    const paymentsWithoutInvoice = await this.prisma.subscriptionPayment.findMany({
      where: {
        companyId,
        status: 'paid',
        invoiceId: null,
        plan: { in: [SubscriptionPlan.PRO, SubscriptionPlan.PLUS] },
      },
      orderBy: [{ verifiedAt: 'asc' }, { createdAt: 'asc' }],
    });

    let created = 0;
    for (const payment of paymentsWithoutInvoice) {
      const issuedAt = payment.verifiedAt ?? payment.consumedAt ?? payment.createdAt;
      const details = (payment.billingDetails ?? null) as { legalName?: string; address?: string; gstin?: string; stateCode?: string } | null;
      await this.createInvoice({
        companyId,
        plan: payment.plan,
        billingCycle: payment.billingCycle,
        // The price before GST; a payment from before GST existed has no breakdown, and its amount is the price.
        amountPaise: payment.netPaise ?? payment.amountPaise - payment.taxPaise,
        taxPaise: payment.taxPaise,
        gstPercent: payment.gstPercent,
        paymentId: payment.id,
        billingAddress: {
          companyName: details?.legalName || billingAddress.companyName,
          address: details?.address || billingAddress.address,
          gstNumber: details?.gstin || undefined,
          stateCode: details?.stateCode || undefined,
        },
        periodStartsAt: payment.periodStartsAt,
        periodEndsAt: payment.periodEndsAt,
        issuedAt,
      });
      created += 1;
    }

    const isPaidPlan =
      company.subscriptionPlan === SubscriptionPlan.PRO ||
      company.subscriptionPlan === SubscriptionPlan.PLUS;

    // A complimentary plan (granted by a platform admin, no payment) is never invoiced: nothing was paid.
    if (created === 0 && isPaidPlan && !company.complimentary) {
      const existing = await this.prisma.subscriptionInvoice.count({ where: { companyId } });
      if (existing === 0 && company.billingCycle) {
        const planId = subscriptionPlanToPlanId(company.subscriptionPlan);
        const interval = billingCycleToInterval(company.billingCycle);
        const amountPaise = legacyOrderAmountPaise(planId, interval);
        const issuedAt = company.paidActivatedAt ?? company.createdAt;
        await this.createInvoice({
          companyId,
          plan: company.subscriptionPlan,
          billingCycle: company.billingCycle,
          amountPaise,
          billingAddress,
          issuedAt,
          onlyIfNone: true,
        });
        created += 1;
        this.logger.log(`Backfilled legacy subscription invoice for company ${companyId}`);
      }
    }

    if (created > 0) {
      this.logger.log(`Backfilled ${created} subscription invoice(s) for company ${companyId}`);
    }
    return created;
  }

  async backfillAllPaidCompanies(): Promise<{ companies: number; invoices: number }> {
    const companies = await this.prisma.company.findMany({
      where: {
        subscriptionPlan: { in: [SubscriptionPlan.PRO, SubscriptionPlan.PLUS] },
        isActive: true,
      },
      select: { id: true },
    });

    let invoices = 0;
    for (const company of companies) {
      invoices += await this.backfillInvoicesForCompany(company.id);
    }
    return { companies: companies.length, invoices };
  }

  /** `backfill: false` only reads (the Control Center must not create invoices by looking). */
  async listForCompany(companyId: string, options: { backfill?: boolean } = {}) {
    if (options.backfill !== false) await this.backfillInvoicesForCompany(companyId);

    return this.prisma.subscriptionInvoice.findMany({
      where: { companyId },
      orderBy: { issuedAt: 'desc' },
      select: {
        id: true,
        invoiceNumber: true,
        plan: true,
        billingCycle: true,
        totalPaise: true,
        currency: true,
        documentType: true,
        issuedAt: true,
      },
    });
  }

  async getForCompany(companyId: string, invoiceId: string) {
    const invoice = await this.prisma.subscriptionInvoice.findFirst({
      where: { id: invoiceId, companyId },
      include: {
        company: { select: { companyName: true, address: true, companyCode: true } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  async renderPdfBuffer(companyId: string, invoiceId: string): Promise<{ buffer: Buffer; filename: string }> {
    const invoice = await this.getForCompany(companyId, invoiceId);
    const html = buildSubscriptionInvoicePdfHtml(invoice);
    const buffer = await renderHtmlToPdfBuffer(html);
    return {
      buffer,
      filename: subscriptionInvoicePdfFilename(invoice.invoiceNumber),
    };
  }
}

function subscriptionPlanToPlanId(plan: SubscriptionPlan): Exclude<PlanId, 'trial'> {
  return plan === SubscriptionPlan.PLUS ? 'plus' : 'pro';
}

function billingCycleToInterval(cycle: BillingCycle): BillingInterval {
  return cycle === BillingCycle.YEARLY ? 'yearly' : 'monthly';
}
