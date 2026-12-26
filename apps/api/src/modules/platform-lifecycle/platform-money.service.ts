import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, Prisma, SubscriptionPlan, SubscriptionStatus, type SubscriptionInvoice, type SubscriptionPayment } from '@prisma/client';
import { isIntraStateSupply, splitGst } from '@/common/plans/billing-quote';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { BillingRefundService } from '../billing/billing-refund.service';
import { SubscriptionService } from '../billing/subscription.service';
import { WorkspaceNoticesService } from '../email-senders/workspace-notices.service';
import { csvCell } from '../platform-overview/platform-audit-reader.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { runOnce } from '../platform/platform-once';
import { sellerDetails } from '../subscription-lifecycle/seller';

const DAY = 86_400_000;
/** India Standard Time, for the invoice register's months (GST returns are filed by the Indian calendar month). */
const IST_OFFSET_MS = 330 * 60_000;
const RAZORPAY_REFUND_ID = /^rfnd_[A-Za-z0-9]{6,40}$/;

/** Whether the credit-note button works (release 13): off until the CA approves the credit-note format. */
export function creditNotesEnabled(config: ConfigService): boolean {
  return String(config.get('PLATFORM_CREDIT_NOTES_ENABLED') ?? '').trim().toLowerCase() === 'true';
}

/** A credit note is for money that came in, also when all of it went back. */
const canBeCredited = (payment: Pick<SubscriptionPayment, 'status'>) => payment.status === 'paid' || payment.status === 'refunded';

/** The GST split of an amount refunded or credited on a payment: tax in the payment's own proportion. */
export function refundBreakdown(
  payment: Pick<SubscriptionPayment, 'amountPaise' | 'taxPaise'>,
  invoice: Pick<SubscriptionInvoice, 'billingAddressSnapshot' | 'placeOfSupply'> | null,
  amountPaise: number,
  sellerState: string | null = sellerDetails().stateCode,
) {
  const total = payment.amountPaise;
  const amount = Math.max(0, Math.min(Math.round(amountPaise), total));
  const taxPaise = total === 0 ? 0 : Math.round((payment.taxPaise * amount) / total);
  const buyerState = (invoice?.billingAddressSnapshot as { stateCode?: string } | null)?.stateCode ?? invoice?.placeOfSupply ?? null;
  const split = splitGst(taxPaise, isIntraStateSupply(sellerState, buyerState));
  return { amountPaise: amount, netPaise: amount - taxPaise, ...split };
}

/** The first instant of a YYYY-MM month in India, and of the month after, as UTC dates. */
export function istMonthRange(month: string): { from: Date; to: Date } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new BadRequestException('The month must look like 2026-12.');
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  return { from: new Date(Date.UTC(y, mo, 1) - IST_OFFSET_MS), to: new Date(Date.UTC(y, mo + 1, 1) - IST_OFFSET_MS) };
}

type PaymentWithInvoice = SubscriptionPayment & { invoice: SubscriptionInvoice | null };

/**
 * Money in the Control Center (release 13). The Control Center records refunds, it never moves money: a refund is made
 * in Razorpay or by bank transfer, then recorded here. Credit notes reuse BillingRefundService.issueCreditNote and stay
 * off until the CA approves them. Every change needs a reason, a per-dialog requestId and a step-up pass (the
 * controller), runs once, and is audited.
 */
@Injectable()
export class PlatformMoneyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly refunds: BillingRefundService,
    private readonly subscriptions: SubscriptionService,
    private readonly notices: WorkspaceNoticesService,
    private readonly audit: PlatformAuditService,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  private async payment(companyId: string, paymentId: string, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<PaymentWithInvoice> {
    const payment = await db.subscriptionPayment.findFirst({ where: { id: paymentId, companyId }, include: { invoice: true } });
    if (!payment) throw new NotFoundException('That payment does not exist for this tenant.');
    return payment;
  }

  /** Credit notes already issued against the payment's invoice, with GST. */
  private async credited(invoiceId: string | null, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<number> {
    if (!invoiceId) return 0;
    const sum = await db.subscriptionInvoice.aggregate({ where: { relatedInvoiceId: invoiceId, documentType: 'CREDIT_NOTE' }, _sum: { totalPaise: true } });
    return sum._sum.totalPaise ?? 0;
  }

  // ---- refunds and credit notes ----

  /** What a refund or credit of this amount means: the GST split, what is left to refund and to credit. Changes nothing. */
  refundPreview(companyId: string, paymentId: string, amountPaise: number) {
    return this.sys(async () => {
      const p = await this.payment(companyId, paymentId);
      const credited = await this.credited(p.invoiceId);
      const refundable = Math.max(0, p.amountPaise - p.refundedPaise);
      const creditable = Math.max(0, p.amountPaise - credited);
      const problems: string[] = [];
      if (p.status !== 'paid') problems.push('Only a paid payment can be refunded.');
      if (!(amountPaise > 0)) problems.push('Enter an amount above zero.');
      if (amountPaise > refundable) problems.push(`At most ${refundable} paise is left to refund on this payment.`);
      return {
        payment: {
          id: p.id,
          method: p.method,
          amountPaise: p.amountPaise,
          taxPaise: p.taxPaise,
          gstPercent: p.gstPercent,
          refundedPaise: p.refundedPaise,
          creditedPaise: credited,
          invoiceNumber: p.invoice?.invoiceNumber ?? null,
        },
        breakdown: refundBreakdown(p, p.invoice, amountPaise),
        refundablePaise: refundable,
        creditablePaise: creditable,
        creditNote: {
          enabled: creditNotesEnabled(this.config),
          possible: canBeCredited(p) && Boolean(p.invoice) && amountPaise > 0 && amountPaise <= creditable,
          why: !canBeCredited(p) ? 'Only a paid payment can be credited.' : !p.invoice ? 'This payment has no invoice to credit.' : amountPaise > creditable ? 'The credit notes would add up to more than was paid.' : null,
        },
        problems,
      };
    });
  }

  /**
   * Records a refund that was made outside the Control Center. A Razorpay refund is named by its refund id, and shares
   * the webhook's claim on that id, so a refund recorded here and later delivered by the webhook counts once.
   */
  async recordRefund(companyId: string, paymentId: string, admin: RequestUser, dto: { amountPaise: number; reference: string; refundedOn: string; reason: string; requestId: string }) {
    const reference = dto.reference.trim();
    const refundedAt = new Date(`${dto.refundedOn}T12:00:00+05:30`);
    if (Number.isNaN(refundedAt.getTime()) || refundedAt.getTime() > Date.now() + DAY) throw new BadRequestException('The refund date cannot be in the future.');
    const outcome = await runOnce(this.prisma, { scope: 'platform-refund-record', requestId: dto.requestId, payload: { companyId, paymentId, ...dto }, adminId: admin.id }, async (tx) => {
      await tx.$queryRaw`SELECT id FROM subscription_payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const p = await this.payment(companyId, paymentId, tx);
      if (p.status !== 'paid') throw new ConflictException({ code: 'PAYMENT_NOT_PAID', message: 'Only a paid payment can have a refund recorded.' });
      const left = p.amountPaise - p.refundedPaise;
      if (!(dto.amountPaise >= 1 && dto.amountPaise <= left)) {
        throw new BadRequestException({ code: 'REFUND_TOO_LARGE', message: left > 0 ? `At most INR ${(left / 100).toFixed(2)} is left to refund on this payment.` : 'This payment is already fully refunded.' });
      }
      if (p.method === 'razorpay') {
        if (!RAZORPAY_REFUND_ID.test(reference)) throw new BadRequestException({ code: 'REFUND_ID_REQUIRED', message: 'For a card or UPI payment, enter the Razorpay refund id (it starts with rfnd_).' });
        const key = `razorpay:refund.processed:${reference}`;
        if (await tx.idempotencyKey.findUnique({ where: { key }, select: { id: true } })) {
          throw new ConflictException({ code: 'REFUND_ALREADY_RECORDED', message: 'This Razorpay refund is already recorded.' });
        }
        await tx.idempotencyKey.create({ data: { key, scope: 'razorpay-webhook', result: { paymentId, recordedBy: 'control-center' } } });
      } else if (reference.length < 3 || reference.length > 64) {
        throw new BadRequestException('Enter the bank reference of the refund (3 to 64 characters).');
      }
      const refundedPaise = p.refundedPaise + dto.amountPaise;
      const status = refundedPaise >= p.amountPaise ? 'refunded' : 'partially_refunded';
      await this.refunds.recordManualRefund(tx, { paymentId: p.id, refundedPaise, refundedAt, amountPaise: dto.amountPaise, reference, status });
      return { paymentId: p.id, refundedPaise, amountPaise: p.amountPaise, status };
    });
    if (!outcome.replayed) {
      await this.sys(() =>
        this.audit.logPlatformAction({
          userId: admin.id,
          adminEmail: admin.email,
          companyId,
          action: 'platform_refund_record',
          entityType: 'SubscriptionPayment',
          entityId: paymentId,
          auditAction: AuditAction.UPDATE,
          reason: dto.reason,
          extra: { amountPaise: dto.amountPaise, reference, refundedOn: dto.refundedOn, refundedPaise: outcome.value.refundedPaise, requestId: dto.requestId },
          tenantCopy: false,
        }),
      );
    }
    return { ...outcome.value, replayed: outcome.replayed };
  }

  /** Issues a credit note with a reason. Off until the CA approves; the total credited never exceeds what was paid. */
  async issueCreditNote(companyId: string, paymentId: string, admin: RequestUser, dto: { amountPaise: number; reason: string; requestId: string }) {
    if (!creditNotesEnabled(this.config)) {
      throw new ConflictException({ code: 'CREDIT_NOTES_OFF', message: 'Credit notes stay off until the CA approves them (PLATFORM_CREDIT_NOTES_ENABLED).' });
    }
    const outcome = await runOnce(this.prisma, { scope: 'platform-credit-note', requestId: dto.requestId, payload: { companyId, paymentId, ...dto }, adminId: admin.id }, async (tx) => {
      await tx.$queryRaw`SELECT id FROM subscription_payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const p = await this.payment(companyId, paymentId, tx);
      if (!canBeCredited(p)) throw new ConflictException({ code: 'PAYMENT_NOT_PAID', message: 'Only a paid payment can be credited.' });
      if (!p.invoiceId) throw new ConflictException({ code: 'NO_INVOICE', message: 'This payment has no invoice to credit.' });
      const credited = await this.credited(p.invoiceId, tx);
      if (!(dto.amountPaise >= 1) || credited + dto.amountPaise > p.amountPaise) {
        throw new BadRequestException({ code: 'CREDIT_TOO_LARGE', message: `The credit notes would add up to more than was paid. At most INR ${(Math.max(0, p.amountPaise - credited) / 100).toFixed(2)} can still be credited.` });
      }
      const note = await this.refunds.issueCreditNote({ paymentId: p.id, refundedPaise: dto.amountPaise, reason: dto.reason }, tx);
      return { creditNoteId: note.id, invoiceNumber: note.invoiceNumber, totalPaise: note.totalPaise, taxPaise: note.taxPaise, creditedPaise: credited + note.totalPaise };
    });
    if (!outcome.replayed) {
      await this.sys(() =>
        this.audit.logPlatformAction({
          userId: admin.id,
          adminEmail: admin.email,
          companyId,
          action: 'platform_credit_note_issue',
          entityType: 'SubscriptionInvoice',
          entityId: outcome.value.creditNoteId,
          recordCode: outcome.value.invoiceNumber,
          auditAction: AuditAction.CREATE,
          reason: dto.reason,
          extra: { paymentId, amountPaise: dto.amountPaise, totalPaise: outcome.value.totalPaise, requestId: dto.requestId },
        }),
      );
    }
    return { ...outcome.value, replayed: outcome.replayed };
  }

  // ---- ending or shortening a paid period ----

  private async periodCompany(companyId: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const c = await db.company.findUnique({
      where: { id: companyId },
      select: { id: true, companyCode: true, subscriptionPlan: true, subscriptionStatus: true, subscriptionEndsAt: true, complimentary: true, pendingPlan: true },
    });
    if (!c) throw new NotFoundException('That tenant does not exist.');
    return c;
  }

  /** The rule, shared by preview and apply: what ending the paid period at `endsAt` changes, or why it cannot. */
  private periodChange(c: Awaited<ReturnType<PlatformMoneyService['periodCompany']>>, endsAtIso: string, now: Date) {
    const requested = new Date(endsAtIso);
    if (Number.isNaN(requested.getTime())) throw new BadRequestException({ code: 'PERIOD_DATE_INVALID', message: 'Pick a valid date.' });
    if (c.subscriptionPlan === SubscriptionPlan.TRIAL) throw new ConflictException({ code: 'PERIOD_NOT_PAID', message: 'This tenant is on a trial; there is no paid period to end.' });
    if (!c.subscriptionEndsAt || c.subscriptionEndsAt.getTime() <= now.getTime() || c.subscriptionStatus !== SubscriptionStatus.ACTIVE) {
      throw new ConflictException({ code: 'PERIOD_NOT_RUNNING', message: 'The paid period has already ended.' });
    }
    if (c.pendingPlan) {
      throw new ConflictException({ code: 'PERIOD_HAS_PENDING_PLAN', message: 'A plan bought to start later is waiting. Shortening the period would move it; handle that with the customer first.' });
    }
    // A date in the past, or today, ends the period now.
    const endedNow = requested.getTime() <= now.getTime();
    const endsAt = endedNow ? now : requested;
    if (endsAt.getTime() >= c.subscriptionEndsAt.getTime()) {
      throw new BadRequestException({ code: 'PERIOD_NOT_SHORTER', message: 'The new end must be before the current end. To give more time, change the plan with a complimentary end date.' });
    }
    return { endsAt, endedNow, daysRemoved: Math.round((c.subscriptionEndsAt.getTime() - endsAt.getTime()) / DAY) };
  }

  /** The payment whose period is running: the one whose period ends at the paid-until date, else the latest applied. */
  private runningPayment(companyId: string, endsAt: Date | null, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    return db.subscriptionPayment.findFirst({
      where: { companyId, status: 'paid', consumedAt: { not: null }, ...(endsAt ? { periodEndsAt: endsAt } : {}) },
      orderBy: { consumedAt: 'desc' },
    });
  }

  periodPreview(companyId: string, endsAt: string, now = new Date()) {
    return this.sys(async () => {
      const c = await this.periodCompany(companyId);
      let change: ReturnType<PlatformMoneyService['periodChange']> | null = null;
      let blocked: { code: string; message: string } | null = null;
      try {
        change = this.periodChange(c, endsAt, now);
      } catch (err) {
        const body = (err as { getResponse?: () => unknown }).getResponse?.() as { code?: string; message?: string } | undefined;
        if (!body?.code) throw err;
        blocked = { code: body.code, message: body.message ?? 'Not allowed.' };
      }
      const payment = await this.runningPayment(companyId, c.subscriptionEndsAt);
      // The unused part of the running payment, before GST and after refunds: what a fair refund would be at most.
      let unusedNetPaise: number | null = null;
      if (change && payment?.periodStartsAt && payment.periodEndsAt) {
        const span = payment.periodEndsAt.getTime() - payment.periodStartsAt.getTime();
        const net = (payment.netPaise ?? payment.amountPaise - payment.taxPaise) * (1 - payment.refundedPaise / Math.max(1, payment.amountPaise));
        const removed = payment.periodEndsAt.getTime() - Math.max(change.endsAt.getTime(), payment.periodStartsAt.getTime());
        unusedNetPaise = span > 0 ? Math.max(0, Math.round((net * removed) / span)) : null;
      }
      return {
        company: { id: c.id, companyCode: c.companyCode, plan: c.subscriptionPlan, status: c.subscriptionStatus, subscriptionEndsAt: c.subscriptionEndsAt?.toISOString() ?? null, complimentary: c.complimentary },
        change: change ? { endsAt: change.endsAt.toISOString(), endedNow: change.endedNow, daysRemoved: change.daysRemoved, statusAfter: change.endedNow ? SubscriptionStatus.EXPIRED : c.subscriptionStatus } : null,
        blocked,
        runningPayment: payment ? { id: payment.id, amountPaise: payment.amountPaise, refundedPaise: payment.refundedPaise, periodStartsAt: payment.periodStartsAt?.toISOString() ?? null, periodEndsAt: payment.periodEndsAt?.toISOString() ?? null } : null,
        unusedNetPaise,
        note: 'No money moves. Make any refund in Razorpay or by bank transfer, then record it on the payment.',
      };
    });
  }

  async changePeriod(companyId: string, admin: RequestUser, dto: { endsAt: string; expectedEndsAt: string; reason: string; requestId: string }) {
    const outcome = await runOnce(this.prisma, { scope: 'platform-paid-period', requestId: dto.requestId, payload: { companyId, ...dto }, adminId: admin.id }, async (tx) => {
      await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId}::uuid FOR UPDATE`;
      const c = await this.periodCompany(companyId, tx);
      // Someone else (a renewal, another admin) changed the period since the preview: refuse rather than guess.
      if ((c.subscriptionEndsAt?.toISOString() ?? null) !== new Date(dto.expectedEndsAt).toISOString()) {
        throw new ConflictException({ code: 'PERIOD_CHANGED_SINCE_PREVIEW', message: 'The paid period changed since you looked. Check it again.' });
      }
      const now = new Date();
      const change = this.periodChange(c, dto.endsAt, now);
      const payment = await this.runningPayment(companyId, c.subscriptionEndsAt, tx);
      await tx.company.update({
        where: { id: companyId },
        data: { subscriptionEndsAt: change.endsAt, ...(change.endedNow ? { subscriptionStatus: SubscriptionStatus.EXPIRED } : {}) },
      });
      // The running payment's period ends with it, so revenue not yet earned stays right.
      if (payment) await this.refunds.endPaymentPeriod(tx, payment.id, change.endsAt);
      return {
        companyCode: c.companyCode,
        before: { subscriptionEndsAt: c.subscriptionEndsAt?.toISOString() ?? null, subscriptionStatus: c.subscriptionStatus },
        after: { subscriptionEndsAt: change.endsAt.toISOString(), subscriptionStatus: change.endedNow ? SubscriptionStatus.EXPIRED : c.subscriptionStatus },
        endedNow: change.endedNow,
        daysRemoved: change.daysRemoved,
        paymentId: payment?.id ?? null,
      };
    });
    const v = outcome.value;
    if (!outcome.replayed) {
      this.subscriptions.clearWriteBlockCache(companyId);
      await this.sys(() =>
        this.audit.logPlatformAction({
          userId: admin.id,
          adminEmail: admin.email,
          companyId,
          action: 'platform_paid_period_change',
          entityType: 'Company',
          entityId: companyId,
          recordCode: v.companyCode,
          auditAction: AuditAction.UPDATE,
          reason: dto.reason,
          oldValues: v.before,
          extra: { ...v.after, daysRemoved: v.daysRemoved, paymentId: v.paymentId, requestId: dto.requestId },
        }),
      );
      const endsOn = new Date(v.after.subscriptionEndsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
      await this.notices.notify(companyId, { type: 'paid_period_changed', endsOn, endedNow: v.endedNow });
    }
    return { ...v, replayed: outcome.replayed };
  }

  // ---- invoice register ----

  /** Every invoice and credit note issued in a month (India time), with the GST split, oldest first. */
  register(month: string) {
    const { from, to } = istMonthRange(month);
    return this.sys(async () => {
      const rows = await this.prisma.subscriptionInvoice.findMany({
        where: { issuedAt: { gte: from, lt: to } },
        orderBy: [{ issuedAt: 'asc' }, { invoiceNumber: 'asc' }],
        take: 5000,
        include: { company: { select: { companyName: true, companyCode: true } }, relatedInvoice: { select: { invoiceNumber: true } } },
      });
      const items = rows.map((r) => ({
        id: r.id,
        companyId: r.companyId,
        companyName: r.company.companyName,
        companyCode: r.company.companyCode,
        documentType: r.documentType,
        invoiceNumber: r.invoiceNumber,
        relatedInvoiceNumber: r.relatedInvoice?.invoiceNumber ?? null,
        issuedAt: r.issuedAt.toISOString(),
        plan: r.plan,
        billingCycle: r.billingCycle,
        buyerGstin: r.gstNumber,
        placeOfSupply: r.placeOfSupply,
        gstPercent: r.gstPercent,
        netPaise: r.amountPaise,
        cgstPaise: r.cgstPaise,
        sgstPaise: r.sgstPaise,
        igstPaise: r.igstPaise,
        taxPaise: r.taxPaise,
        totalPaise: r.totalPaise,
        reason: r.reason,
      }));
      const sum = (type: string, key: 'netPaise' | 'taxPaise' | 'totalPaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise') =>
        items.filter((i) => i.documentType === type).reduce((acc, i) => acc + i[key], 0);
      const keys = ['netPaise', 'cgstPaise', 'sgstPaise', 'igstPaise', 'taxPaise', 'totalPaise'] as const;
      const invoices = Object.fromEntries(keys.map((k) => [k, sum('INVOICE', k)])) as Record<(typeof keys)[number], number>;
      const credits = Object.fromEntries(keys.map((k) => [k, sum('CREDIT_NOTE', k)])) as Record<(typeof keys)[number], number>;
      const net = Object.fromEntries(keys.map((k) => [k, invoices[k] - credits[k]])) as Record<(typeof keys)[number], number>;
      return {
        month,
        timeZone: 'Asia/Kolkata',
        items,
        truncated: rows.length >= 5000,
        totals: { invoices: { count: items.filter((i) => i.documentType === 'INVOICE').length, ...invoices }, creditNotes: { count: items.filter((i) => i.documentType === 'CREDIT_NOTE').length, ...credits }, net },
      };
    });
  }

  /** The month's register as CSV, in rupees; audited. */
  async registerCsv(month: string, admin: RequestUser) {
    const data = await this.register(month);
    const rupees = (p: number) => (p / 100).toFixed(2);
    const header = ['Date (IST)', 'Type', 'Number', 'Against invoice', 'Workspace', 'Workspace code', 'Buyer GSTIN', 'Place of supply', 'GST %', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Total', 'Reason'];
    const lines = data.items.map((i) => [
      new Date(new Date(i.issuedAt).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10),
      i.documentType === 'CREDIT_NOTE' ? 'Credit note' : 'Invoice',
      i.invoiceNumber,
      i.relatedInvoiceNumber ?? '',
      i.companyName,
      i.companyCode,
      i.buyerGstin ?? '',
      i.placeOfSupply ?? '',
      String(i.gstPercent),
      rupees(i.netPaise),
      rupees(i.cgstPaise),
      rupees(i.sgstPaise),
      rupees(i.igstPaise),
      rupees(i.totalPaise),
      i.reason ?? '',
    ]);
    const csv = [header, ...lines].map((line) => line.map(csvCell).join(',')).join('\n');
    await this.sys(() =>
      this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_invoice_register_export',
        entityType: 'SubscriptionInvoice',
        entityId: month,
        auditAction: AuditAction.EXPORT_AUDIT,
        extra: { month, rows: data.items.length, truncated: data.truncated },
        tenantCopy: false,
      }),
    );
    return { csv, filename: `invoice-register-${month}.csv`, rows: data.items.length };
  }
}
