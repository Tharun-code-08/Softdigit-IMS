import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { randomUUID } from 'crypto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { Prisma } from '@prisma/client';
import { isDowngrade, toSubscriptionPlan } from '../../common/plans/plan-config';
import { PrismaService } from '../../prisma/prisma.service';
import { LifecycleOrchestratorService } from '../subscription-lifecycle/lifecycle-orchestrator.service';
import { SubscriptionInvoiceService } from '../subscription-lifecycle/subscription-invoice.service';
import { CouponService } from '../coupons/coupon.service';
import { CouponQuoteDto } from '../coupons/dto/coupon.dto';
import { BillingQuoteService, type PricingContext } from './billing-quote.service';
import { billingContactEmail, normalizeBillingDetails } from './billing-details';
import { BillingContactDto, CreateOrderDto, VerifyPaymentDto } from './dto/billing.dto';
import { appendPaymentStatus, historyEntry } from './payment-history';
import { notifySubscriptionActivated } from './notify-activation';
import { RazorpayService } from './razorpay.service';
import { SubscriptionService } from './subscription.service';

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly razorpay: RazorpayService,
    private readonly subscriptions: SubscriptionService,
    private readonly prisma: PrismaService,
    private readonly lifecycle: LifecycleOrchestratorService,
    private readonly invoices: SubscriptionInvoiceService,
    private readonly coupons: CouponService,
    private readonly quotes: BillingQuoteService,
  ) {}

  @Post('coupon-quote')
  @RequirePermission('billing:manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Check a coupon code for an upgrade and show the discounted price' })
  async couponQuote(@CurrentUser() user: RequestUser, @Body() dto: CouponQuoteDto) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    return this.coupons.quote({ code: dto.code, plan: dto.plan, billing: dto.billing, companyId });
  }

  @Post('quote')
  @RequirePermission('billing:manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'What an order will cost: price, promotion, upgrade credit, GST and total' })
  async quote(@CurrentUser() user: RequestUser, @Body() dto: CreateOrderDto) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    const quote = await this.quotes.quote({ companyId, plan: dto.plan, billing: dto.billing, couponCode: dto.couponCode, changeMode: dto.changeMode });
    const { coupon, ...rest } = quote;
    return { ...rest, couponCode: coupon?.code ?? null };
  }

  @Post('upgrade-order')
  @RequirePermission('billing:manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create a Razorpay order bound to the current organisation' })
  async createUpgradeOrder(@CurrentUser() user: RequestUser, @Body() dto: CreateOrderDto) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { subscriptionPlan: true },
    });
    if (!company) throw new BadRequestException('Organisation not found');
    const plan = toSubscriptionPlan(dto.plan);
    // The new pricing rules start a lower plan at renewal (the quote checks it fits); today's rules refuse it.
    if (!(await this.quotes.newRulesFor(companyId)) && isDowngrade(company.subscriptionPlan, plan)) {
      throw new BadRequestException(
        `Downgrades are not allowed. Current plan: ${company.subscriptionPlan}, requested: ${plan}.`,
      );
    }
    return this.createPaymentOrder(dto, companyId);
  }

  /**
   * An order created with a company id is bound to it: only that organisation
   * can apply it, and it is applied automatically once paid (verify-payment or
   * the payment.captured webhook), even if the browser closes first.
   */
  private async createPaymentOrder(dto: CreateOrderDto, companyId: string | null) {
    if (!this.razorpay.isConfigured()) {
      throw new BadRequestException('Payment gateway is not configured');
    }
    const quote = await this.quotes.quote({
      companyId,
      plan: dto.plan,
      billing: dto.billing,
      couponCode: dto.couponCode,
      changeMode: dto.changeMode,
    });
    const details = normalizeBillingDetails(dto.billingDetails);
    const receipt = `rcpt_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    try {
      const order = await this.razorpay.createOrder({ amountPaise: quote.totalPaise, receipt });
      await this.prisma.subscriptionPayment.create({
        data: {
          companyId,
          plan: quote.plan,
          billingCycle: quote.billingCycle,
          amountPaise: quote.totalPaise,
          couponId: quote.coupon?.couponId ?? null,
          razorpayOrderId: order.orderId,
          status: 'created',
          netPaise: quote.netPaise,
          taxPaise: quote.taxPaise,
          gstPercent: quote.gstPercent,
          creditPaise: quote.creditPaise,
          discountPaise: quote.discountPaise,
          bonusMonths: quote.bonusMonths,
          pricingVersion: quote.pricingVersion,
          changeMode: quote.changeMode,
          billingDetails: details ? (details as Prisma.InputJsonValue) : undefined,
          statusHistory: [historyEntry('created', 'api')],
        },
      });
      // Kept on the workspace so the next order starts with the same details.
      if (companyId && details) {
        // A form that does not ask for the billing contact keeps the one already saved; an empty one clears it.
        const kept = dto.billingDetails?.email === undefined
          ? billingContactEmail((await this.prisma.company.findUnique({ where: { id: companyId }, select: { billingDetails: true } }))?.billingDetails)
          : null;
        const saved = kept ? { ...details, email: kept } : details;
        await this.prisma.company.update({ where: { id: companyId }, data: { billingDetails: saved as Prisma.InputJsonValue } });
      }
      return {
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        key_id: this.razorpay.keyId(),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to start payment';
      throw new BadRequestException(`Payment order failed: ${message}`);
    }
  }

  @Public()
  @SystemAccess('Verifies a Razorpay payment by its signed order id; the order row carries the company')
  @Post('verify-payment')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify Razorpay payment signature' })
  async verifyPayment(@Body() dto: VerifyPaymentDto) {
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = dto;
    if (!orderId || !paymentId || !signature) {
      throw new BadRequestException('Missing payment verification fields');
    }
  if (!this.razorpay.verifyPaymentSignature({ orderId, paymentId, signature })) {
      throw new BadRequestException('Payment signature verification failed');
    }
    const payment = await this.prisma.subscriptionPayment.findUnique({
      where: { razorpayOrderId: orderId },
    });
    if (!payment) {
      throw new BadRequestException('Order not found');
    }
    try {
      await this.razorpay.fetchCapturedPayment(paymentId, orderId, payment.amountPaise);
    } catch {
      throw new BadRequestException('Payment has not been captured for this order and amount.');
    }
    const now = new Date();
    await this.prisma.subscriptionPayment.update({
      where: { id: payment.id },
      data: {
        razorpayPaymentId: paymentId,
        status: 'paid',
        verifiedAt: now,
      },
    });
    await appendPaymentStatus(this.prisma, orderId, 'paid', 'verify-payment');
    const activatedCompanyId = await this.subscriptions.applyBoundPayment(orderId, paymentId);
    if (activatedCompanyId) {
      await notifySubscriptionActivated(this.lifecycle, activatedCompanyId, payment);
    }
    return {
      ok: true,
      order_id: orderId,
      payment_id: paymentId,
      plan: payment.plan,
      billing_cycle: payment.billingCycle,
    };
  }

  @Get('subscription')
  @RequirePermission('billing:manage')
  @ApiOperation({ summary: 'Current organisation subscription snapshot' })
  async subscription(@CurrentUser() user: RequestUser) {
    const snap = await this.subscriptions.getSnapshotForUser(user);
    if (!snap) throw new BadRequestException('No organisation linked to this account');
    return this.withPricing(user, snap);
  }

  private async snapshotWithPricing(user: RequestUser) {
    const snap = await this.subscriptions.getSnapshotForUser(user);
    return snap ? this.withPricing(user, snap) : snap;
  }

  /** The subscription with the pricing facts of its workspace: rules in force, plan name, renewal discount, trial length. */
  private async withPricing<T extends object>(user: RequestUser, snap: T): Promise<T & { pricing: PricingContext }> {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    return { ...snap, pricing: await this.quotes.pricingContext(companyId as string) };
  }

  @Post('upgrade')
  @RequirePermission('billing:manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Apply verified payment to current organisation' })
  async upgrade(@CurrentUser() user: RequestUser, @Body() dto: VerifyPaymentDto) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = dto;
    if (!this.razorpay.verifyPaymentSignature({ orderId, paymentId, signature })) {
      throw new UnauthorizedException('Payment signature verification failed');
    }
    const payment = await this.prisma.subscriptionPayment.findUnique({
      where: { razorpayOrderId: orderId },
    });
    if (!payment || payment.status !== 'paid') {
      throw new BadRequestException('Payment not verified');
    }
    if (await this.subscriptions.isOnboardingOrder(orderId)) {
      throw new BadRequestException('Complete this payment through its Google onboarding session.');
    }
    if (payment.consumedAt) {
      // A retry after a lost response: this payment already activated this
      // organisation, so report success instead of an error.
      if (payment.companyId === companyId) return this.snapshotWithPricing(user);
      throw new BadRequestException('Payment already used');
    }
    if (payment.companyId && payment.companyId !== companyId) {
      throw new BadRequestException('This payment was started for a different organisation');
    }
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { subscriptionPlan: true },
    });
    if (!company) {
      throw new BadRequestException('Organisation not found');
    }
    if (payment.changeMode === 'legacy' && isDowngrade(company.subscriptionPlan, payment.plan)) {
      throw new BadRequestException(
        `Downgrades are not allowed. Current plan: ${company.subscriptionPlan}, requested: ${payment.plan}.`,
      );
    }
    await this.subscriptions.activatePaidPlan({
      companyId,
      plan: payment.plan,
      billingCycle: payment.billingCycle,
      paymentId,
      orderId,
      amountPaise: payment.amountPaise,
    });

    await notifySubscriptionActivated(this.lifecycle, companyId, payment);

    return this.snapshotWithPricing(user);
  }

  @Get('contact')
  @RequirePermission('billing:manage')
  @ApiOperation({ summary: 'The billing contact: where invoices and billing notices are copied besides the owner' })
  async contact(@CurrentUser() user: RequestUser) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { billingDetails: true } });
    return { email: billingContactEmail(company?.billingDetails) };
  }

  @Put('contact')
  @RequirePermission('billing:manage')
  @ApiOperation({ summary: 'Set or clear the billing contact email (the rest of the billing details stay)' })
  async setContact(@CurrentUser() user: RequestUser, @Body() dto: BillingContactDto) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { billingDetails: true } });
    const current = company?.billingDetails && typeof company.billingDetails === 'object' ? (company.billingDetails as Record<string, string | null>) : {};
    const details = normalizeBillingDetails({ ...current, email: dto.email ?? null });
    await this.prisma.company.update({
      where: { id: companyId },
      data: { billingDetails: details ? (details as Prisma.InputJsonValue) : Prisma.DbNull },
    });
    return { email: details?.email ?? null };
  }

  @Post('marketing-opt-out')
  @RequirePermission('billing:manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Opt out of platform marketing lifecycle emails' })
  async marketingOptOut(@CurrentUser() user: RequestUser) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    await this.prisma.company.update({
      where: { id: companyId },
      data: { platformMarketingOptOut: true },
    });
    return { ok: true };
  }

  @Get('invoices')
  @RequirePermission('billing:manage')
  @ApiOperation({ summary: 'List SaaS subscription invoices for current organisation' })
  async listInvoices(@CurrentUser() user: RequestUser) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    return this.invoices.listForCompany(companyId);
  }

  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @Get('invoices/:id/pdf')
  @RequirePermission('billing:manage')
  @ApiOperation({ summary: 'Download SaaS subscription invoice PDF' })
  async downloadInvoicePdf(
    @CurrentUser() user: RequestUser,
    @Param('id') invoiceId: string,
    @Res() res: Response,
  ) {
    const companyId = await this.subscriptions.resolveCompanyIdForUser(user);
    if (!companyId) throw new BadRequestException('No organisation linked to this account');
    const { buffer, filename } = await this.invoices.renderPdfBuffer(companyId, invoiceId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  }
}
