import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DocumentWhatsAppService } from '../whatsapp-business/document-whatsapp.service';
import { AuditAction, DocumentEmailTrigger, InvoiceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { invoiceOpenBalance } from '../../common/utils/invoice-balance';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { shopToday } from '../../common/utils/tenant-today';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { asMoney, assertNonNegativeMoney, assertPositiveMoney, roundMoney } from '../../common/utils/money';
import { getIdempotentResult, setIdempotentResult, keyReused } from '../../common/utils/idempotency';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { CreatePaymentDto } from './dto/create-payment.dto';
import type { ListPaymentsDto } from './dto/list-payments.dto';
import type { ReversePaymentDto } from './dto/reverse-payment.dto';
import { searchTerm } from '../../common/utils/list-search';
import { SubscriptionService } from '../billing/subscription.service';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { paymentReceivedDefaults } from '../email-notifications/email-notifications.outbound';
import type { PaymentReceivedEmailContent } from '../../common/mail/transactional-email.templates';
import { formatEmailMoney } from '../../common/mail/email-formatters';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import { OutboxService } from '../../common/event-platform/outbox.service';
import { emitInvoicePaid } from '../invoices/invoice-paid.event';
import { settlementStatus } from '../accounting/payment-entries/payment-entry-rules';
import { DocumentVoucherService, type VoucherLine } from '../accounting/posting/document-voucher.service';
import { receiptLines } from '../accounting/posting/sales-lines';
import { documentRate, foreignReceiptLines, isForeignDocument } from '../accounting/posting/document-fx';
import { booksFxSettings, rateFor } from '../accounting/fx/rate-for';
import { isPhoneAppRequest } from '../../common/context/phone-app-request';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly subscriptions: SubscriptionService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentEmail: DocumentEmailService,
    private readonly outbox: OutboxService,
    private readonly vouchers: DocumentVoucherService,
    /** Customer documents on the workspace's own WhatsApp number; absent in hand-built unit tests. */
    @Optional() private readonly documentWhatsApp?: DocumentWhatsAppService,
  ) {}

  async list(user: RequestUser, query: ListPaymentsDto = {}) {
    const take = query.take && query.take > 0 ? Math.min(query.take, 100) : 20;
    if (query.shop_id) assertShopScope(user, query.shop_id);
    const where: Prisma.PaymentReceiptWhereInput = { shop: shopListWhere(user) };
    if (query.shop_id) where.shopId = query.shop_id;
    if (query.invoice_id) where.invoiceId = query.invoice_id;
    if (query.customer_id) where.invoice = { customerId: query.customer_id };
    const search = searchTerm(query.search);
    if (search) {
      where.OR = [
        { receiptNumber: { contains: search, mode: 'insensitive' } },
        { reference: { contains: search, mode: 'insensitive' } },
        { invoice: { invoiceNumber: { contains: search, mode: 'insensitive' } } },
        { invoice: { walkInName: { contains: search, mode: 'insensitive' } } },
        { invoice: { customer: { customerName: { contains: search, mode: 'insensitive' } } } },
      ];
    }
    if (query.date_from || query.date_to) {
      where.receiptDate = {
        ...(query.date_from ? { gte: new Date(query.date_from) } : {}),
        ...(query.date_to ? { lte: new Date(query.date_to) } : {}),
      };
    }

    const rows = await this.prisma.paymentReceipt.findMany({
      where,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      // Newest first; id is the unique tiebreaker that keeps cursor paging stable.
      orderBy: [{ receiptDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        receiptNumber: true,
        receiptDate: true,
        amount: true,
        currency: true,
        method: true,
        reference: true,
        invoiceId: true,
        shopId: true,
        paymentEntryId: true,
        reversedAt: true,
        invoice: {
          select: {
            id: true,
            invoiceNumber: true,
            totalValue: true,
            paidValue: true,
            creditedValue: true,
            walkInName: true,
            customer: { select: { id: true, customerCode: true, customerName: true } },
          },
        },
      },
    });
    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? items[items.length - 1]?.id ?? null : null;
    // Who paid stands on the row itself: the customer, and a walk-in buyer by their own name.
    const data = items.map(({ invoice: { customer, walkInName, ...invoice }, ...row }) => ({ ...row, customer, walkInName, invoice }));
    return { data, meta: { nextCursor, limit: take, hasMore } };
  }

  async create(user: RequestUser, dto: CreatePaymentDto) {
    const amount = roundMoney(asMoney(dto.amount ?? 0));
    assertPositiveMoney(amount, 'Payment amount');

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const idempotencyKey = dto.idempotencyKey;
      // Client-chosen keys are namespaced per tenant, and a replay must still
      // pass the shop check and match the original request.
      const idemScope = user.companyId ? `payment:create:company:${user.companyId}` : `payment:create:user:${user.id}`;
      const cached = await getIdempotentResult<{ paymentId: string }>(tx, idempotencyKey, idemScope);
      if (cached?.paymentId) {
        const prior = await tx.paymentReceipt.findUnique({
          where: { id: cached.paymentId },
          include: { invoice: true, shop: true },
        });
        if (prior) {
          assertShopScope(user, prior.shopId);
          // A phone app is also told when the same key names another amount.
          if (prior.invoiceId !== dto.invoiceId || (isPhoneAppRequest() && !asMoney(prior.amount).eq(amount))) {
            throw keyReused('Idempotency key was already used for a different payment');
          }
          return prior;
        }
      }

      // Re-read the invoice INSIDE the transaction so that concurrent payments
      // cannot both observe the same paid_value and overpay (lost-update race).
      const invoice = await tx.invoiceHeader.findUnique({ where: { id: dto.invoiceId } });
      if (!invoice) throw new NotFoundException('Invoice not found');
      assertShopScope(user, invoice.shopId);
      await this.subscriptions.assertFeatureForShop(invoice.shopId, 'payments');

      if (invoice.status === InvoiceStatus.VOID) {
        throw new BadRequestException('Cannot collect payment on a voided invoice');
      }

      // Credit notes applied to the invoice (returns) are owed no longer.
      const openBalance = invoiceOpenBalance(invoice);
      assertNonNegativeMoney(openBalance, 'Invoice open balance');
      if (amount.gt(openBalance)) {
        throw new BadRequestException(
          `Payment amount exceeds open balance (${openBalance.toString()})`,
        );
      }

      const newPaid = roundMoney(asMoney(invoice.paidValue).add(amount));
      const status = newPaid.add(invoice.creditedValue).greaterThanOrEqualTo(invoice.totalValue)
        ? InvoiceStatus.PAID
        : InvoiceStatus.PARTIALLY_PAID;

      // Conditional update: only succeeds if paid_value is still the value we
      // observed. Concurrent payment attempts will affect 0 rows here and we
      // surface a 409 so the client can retry against the new state.
      const updated = await tx.invoiceHeader.updateMany({
        // Also unchanged credit: a credit note applied concurrently changes the open balance.
        where: { id: invoice.id, paidValue: invoice.paidValue, creditedValue: invoice.creditedValue },
        data: {
          paidValue: newPaid,
          status,
          updatedById: user.id,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Invoice was modified by another payment. Please retry.',
        );
      }
      if (status === InvoiceStatus.PAID) {
        await emitInvoicePaid(this.outbox, tx, { ...invoice, paidValue: newPaid });
      }

      // Undated: today in the shop's own calendar (the UTC date is still yesterday from midnight to 05:30 IST),
      // numbered by the moment itself.
      const now = new Date();
      const receiptDate = dto.receiptDate ? new Date(dto.receiptDate) : await shopToday(tx, invoice.shopId, now);
      const receiptNumber =
        dto.receiptNumber?.trim() ||
        (await this.numbers.nextConfiguredNumber(tx, {
          shopId: invoice.shopId,
          docType: 'RCPT',
          date: dto.receiptDate ? receiptDate : now,
        }));

      // A foreign-currency invoice with the books active: the receipt has its own rate (given, else the company's on
      // its date, not stale); Debtors comes off at the invoice's, the difference a realized exchange gain or loss.
      // An invoice without a rate is in the base currency, whatever its currency says (see isForeignDocument).
      const booksCompany = await this.vouchers.activeCompany(tx, invoice.shopId);
      const foreign = booksCompany ? isForeignDocument(invoice, (await booksFxSettings(tx, booksCompany)).baseCurrency) : false;
      const receiptRate = foreign ? (dto.exchangeRate ? new Prisma.Decimal(dto.exchangeRate) : (await rateFor(tx, booksCompany!, invoice.currency, receiptDate)).rate) : null;
      const settledBefore = asMoney(invoice.paidValue).add(invoice.creditedValue);

      const payment = await tx.paymentReceipt.create({
        data: {
          receiptNumber,
          receiptDate,
          invoiceId: invoice.id,
          shopId: invoice.shopId,
          amount,
          // A receipt is in the currency of the invoice it pays.
          currency: invoice.currency,
          fxRateUsed: receiptRate ?? invoice.fxRateUsed,
          method: dto.method ?? null,
          reference: dto.reference ?? null,
          remarks: dto.remarks ?? null,
          createdById: user.id,
        },
        include: { invoice: { include: { customer: true } }, shop: true },
      });

      // Books active: Dr Cash or Bank / Cr Debtors (the invoice's customer), on the receipt date.
      const receivedInto = await this.vouchers.cashOrBankAccount(tx, payment.shopId, payment.method);
      if (receivedInto) {
        await this.vouchers.post(tx, {
          shopId: payment.shopId,
          sourceType: 'PAYMENT_RECEIPT',
          sourceId: payment.id,
          sourceEvent: 'POST',
          postingDate: payment.receiptDate,
          reference: payment.receiptNumber,
          description: `Receipt ${payment.receiptNumber} from ${payment.invoice.customer.customerName} for ${invoice.invoiceNumber}`,
          createdById: user.id,
          lines: receiptRate
            ? foreignReceiptLines(payment, invoice.customerId, receivedInto, { invoice: documentRate(invoice), receipt: receiptRate }, settledBefore)
            : receiptLines(payment, invoice.customerId, receivedInto),
        });
      }

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'PAYMENT_RECEIPT',
          entityId: payment.id,
          newValues: {
            receiptNumber: payment.receiptNumber,
            invoiceId: payment.invoiceId,
            amount: payment.amount.toString(),
            status,
          },
        },
        tx,
      );

      await setIdempotentResult(
        tx,
        idempotencyKey,
        { paymentId: payment.id },
        user.id,
        idemScope,
      );

      return payment;
    }).then(async (payment) => {
      await this.autoSendPaymentReceivedEmail(user, payment).catch(() => undefined);
      await this.documentWhatsApp?.queueAuto(user.id, 'payment', payment.id);
      return payment;
    });
  }

  /**
   * Takes a receipt back: it is kept with its number and marked reversed, its invoice is owed the money again, and the
   * books are corrected today. The customer is not told, and reminders that ended when the invoice was paid do not
   * start again by themselves.
   */
  async reverse(user: RequestUser, id: string, dto: ReversePaymentDto) {
    const reason = dto.reason.trim();
    if (reason.length < 3) throw new BadRequestException('A reason of at least 3 characters is required');

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const payment = await tx.paymentReceipt.findUnique({ where: { id }, include: { invoice: true } });
      if (!payment) throw new NotFoundException('Payment receipt not found');
      assertShopScope(user, payment.shopId);
      await this.subscriptions.assertFeatureForShop(payment.shopId, 'payments');

      const alreadyReversed = () => new ConflictException({ code: 'ALREADY_REVERSED', message: 'This receipt is already reversed.' });
      if (payment.reversedAt) throw alreadyReversed();
      // The entry carries the ledger posting, so it is undone there.
      if (payment.paymentEntryId) {
        throw new ConflictException({ code: 'MADE_BY_PAYMENT_ENTRY', message: 'This receipt was made by a payment entry. Undo it on the payment entry, on the website.' });
      }
      const { invoice } = payment;
      if (invoice.status === InvoiceStatus.VOID) {
        throw new BadRequestException({ code: 'INVOICE_VOID', message: 'The invoice of this receipt is void, so the receipt stays as it is.' });
      }
      if (invoice.fromTill || invoice.posShiftId) {
        throw new BadRequestException({ code: 'TILL_BILL', message: 'This is a counter sale. Take the goods back with a return.' });
      }

      const newPaid = roundMoney(asMoney(invoice.paidValue).sub(payment.amount));
      if (newPaid.lt(0)) throw new ConflictException('The invoice records less paid than this receipt; refresh and retry');
      if (await this.handedBackMoreThan(tx, invoice, newPaid)) {
        throw new BadRequestException({ code: 'MONEY_HANDED_BACK', message: 'Money was already handed back on this sale, so this receipt cannot be reversed.' });
      }

      const status = settlementStatus(invoice.totalValue, newPaid.add(invoice.creditedValue));
      // Guarded on what was just read, so a payment or a credit that lands meanwhile is not lost.
      const updated = await tx.invoiceHeader.updateMany({
        where: { id: invoice.id, paidValue: invoice.paidValue, creditedValue: invoice.creditedValue },
        data: { paidValue: newPaid, status, updatedById: user.id },
      });
      if (updated.count === 0) throw new ConflictException('The invoice changed meanwhile; refresh and retry');
      const reversed = await tx.paymentReceipt.updateMany({
        where: { id, reversedAt: null },
        data: { reversedAt: new Date(), reversedById: user.id, reversalReason: reason, updatedById: user.id },
      });
      if (reversed.count === 0) throw alreadyReversed();

      // Books active: the receipt's voucher is reversed, dated today; a receipt from before the books is undone against
      // the opening balances instead.
      await this.vouchers.reverseOrMirror(tx, {
        shopId: payment.shopId,
        sourceType: 'PAYMENT_RECEIPT',
        sourceId: payment.id,
        originalEvent: 'POST',
        event: 'REVERSE',
        reference: payment.receiptNumber,
        description: `Receipt ${payment.receiptNumber} reversed: ${reason}`.slice(0, 500),
        createdById: user.id,
        lines: () => this.linesAsPosted(tx, payment, invoice, newPaid.add(invoice.creditedValue)),
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'PAYMENT_RECEIPT',
          entityId: payment.id,
          oldValues: { reversed: false, invoiceStatus: invoice.status, paidValue: invoice.paidValue.toString() },
          newValues: {
            reversed: true,
            reason,
            receiptNumber: payment.receiptNumber,
            invoiceId: invoice.id,
            amount: payment.amount.toString(),
            invoiceStatus: status,
            paidValue: newPaid.toString(),
          },
        },
        tx,
      );

      return { ok: true, reversedPaymentId: payment.id, invoiceId: invoice.id, paidValue: newPaid.toString(), status };
    });
  }

  /**
   * Whether more was handed back for returns than would stay paid. A return that names only its order gives back what
   * was paid on any bill of it, and is written down on one of them: so the bills of an order are also taken together.
   */
  private async handedBackMoreThan(tx: Prisma.TransactionClient, invoice: { id: string; salesOrderId: string | null }, staysPaid: Prisma.Decimal): Promise<boolean> {
    const handedBackOn = async (ids: string[]) =>
      asMoney((await tx.customerRefund.aggregate({ where: { invoiceId: { in: ids } }, _sum: { amount: true } }))._sum.amount ?? 0);
    if ((await handedBackOn([invoice.id])).gt(staysPaid)) return true;
    if (!invoice.salesOrderId) return false;
    const others = await tx.invoiceHeader.findMany({
      where: { salesOrderId: invoice.salesOrderId, id: { not: invoice.id }, status: { not: InvoiceStatus.VOID } },
      select: { id: true, paidValue: true },
    });
    if (!others.length) return false;
    const staysPaidOnOrder = others.reduce((sum, bill) => sum.add(bill.paidValue), staysPaid);
    return (await handedBackOn([invoice.id, ...others.map((bill) => bill.id)])).gt(staysPaidOnOrder);
  }

  /** What a receipt posts: Dr Cash or Bank / Cr Debtors, a foreign-currency one at its own and its invoice's rate. */
  private async linesAsPosted(
    tx: Prisma.TransactionClient,
    payment: { shopId: string; amount: Prisma.Decimal; method: string | null; fxRateUsed: Prisma.Decimal | null },
    invoice: { customerId: string; currency: string; fxRateUsed: Prisma.Decimal | null },
    settledBefore: Prisma.Decimal,
  ): Promise<VoucherLine[]> {
    const booksCompany = await this.vouchers.activeCompany(tx, payment.shopId);
    const receivedInto = await this.vouchers.cashOrBankAccount(tx, payment.shopId, payment.method);
    if (!booksCompany || !receivedInto) return [];
    return isForeignDocument(invoice, (await booksFxSettings(tx, booksCompany)).baseCurrency)
      ? foreignReceiptLines(payment, invoice.customerId, receivedInto, { invoice: documentRate(invoice), receipt: documentRate(payment) }, settledBefore)
      : receiptLines(payment, invoice.customerId, receivedInto);
  }

  async get(user: RequestUser, id: string) {
    const payment = await this.prisma.paymentReceipt.findUnique({
      where: { id },
      include: { invoice: { include: { customer: true } }, shop: true },
    });
    if (!payment) throw new NotFoundException('Payment receipt not found');
    assertShopScope(user, payment.shopId);
    await this.subscriptions.assertFeatureForShop(payment.shopId, 'payments');
    return payment;
  }

  async sendToCustomer(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const payment = await this.get(user, id);
    if (payment.reversedAt) throw new BadRequestException('A reversed receipt cannot be sent to the customer');
    const recipient = documentRecipient(
      payment.invoice.customer?.email,
      options,
      `Customer email is missing for "${payment.invoice.customer?.customerName ?? 'Customer'}". Add an email on the customer record and try again.`,
    );

    const shop = await this.prisma.shop.findUnique({
      where: { id: payment.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) {
      throw new BadRequestException('Shop not linked to a company');
    }

    const content = this.buildPaymentEmailContent(payment, shop.company?.companyName ?? 'Company');
    const defaults = paymentReceivedDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      payment.shopId,
      'payment_received',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Payment email notifications are disabled in settings.');
    }

    const trigger = options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL;
    return this.documentEmail.sendPaymentEmail(user, {
      ...sendExtras(options, { customerId: payment.invoice.customerId }),
      paymentId: id,
      companyId: shop.companyId,
      shopId: payment.shopId,
      recipient,
      content,
      prepared,
      documentNumber: payment.receiptNumber,
      trigger,
    });
  }

  private buildPaymentEmailContent(
    payment: {
      receiptNumber: string;
      amount: Prisma.Decimal;
      invoice: {
        invoiceNumber: string;
        totalValue: Prisma.Decimal;
        paidValue: Prisma.Decimal;
        creditedValue?: Prisma.Decimal;
        customer?: { customerName: string } | null;
      };
    },
    companyName: string,
  ): PaymentReceivedEmailContent {
    const balance = Number(invoiceOpenBalance(payment.invoice));
    return {
      customerName: payment.invoice.customer?.customerName ?? 'Customer',
      invoiceNumber: payment.invoice.invoiceNumber,
      receiptNumber: payment.receiptNumber,
      amountPaid: formatEmailMoney(payment.amount),
      balanceDue: formatEmailMoney(Math.max(balance, 0)),
      paymentType: balance <= 0 ? 'Full' : 'Partial',
      companyName,
    };
  }

  private async autoSendPaymentReceivedEmail(
    user: RequestUser,
    payment: {
      id: string;
      receiptNumber: string;
      amount: Prisma.Decimal;
      shopId: string;
      invoice: {
        invoiceNumber: string;
        totalValue: Prisma.Decimal;
        paidValue: Prisma.Decimal;
        creditedValue?: Prisma.Decimal;
        customer?: { customerName: string; email: string | null } | null;
      };
    },
  ) {
    const recipient = payment.invoice.customer?.email?.trim();
    if (!recipient) return;

    const shop = await this.prisma.shop.findUnique({
      where: { id: payment.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) return;

    const content = this.buildPaymentEmailContent(payment, shop.company?.companyName ?? 'Company');
    const defaults = paymentReceivedDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      payment.shopId,
      'payment_received',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) return;

    await this.documentEmail.sendPaymentEmail(user, {
      paymentId: payment.id,
      companyId: shop.companyId,
      shopId: payment.shopId,
      recipient,
      content,
      prepared,
      documentNumber: payment.receiptNumber,
      trigger: DocumentEmailTrigger.AUTO,
    });
  }
}
