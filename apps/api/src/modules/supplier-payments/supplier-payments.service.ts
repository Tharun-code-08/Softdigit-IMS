import { supplierBillCredits, supplierBillOpenBalance } from '../../common/utils/invoice-balance';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, DocumentEmailTrigger, GlPartyType, Prisma, SupplierBillStatus } from '@prisma/client';
import { DocumentVoucherService, type VoucherLine } from '../accounting/posting/document-voucher.service';
import { documentRate, foreignPaymentLines, isForeignDocument } from '../accounting/posting/document-fx';
import { booksFxSettings, rateFor } from '../accounting/fx/rate-for';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { shopToday } from '../../common/utils/tenant-today';
import { assertCompanyId } from '../../common/utils/assert-company-id';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { asMoney, assertNonNegativeMoney, assertPositiveMoney, roundMoney } from '../../common/utils/money';
import { getIdempotentResult, setIdempotentResult, keyReused } from '../../common/utils/idempotency';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { CreateSupplierPaymentDto } from './dto/create-supplier-payment.dto';
import type { ListSupplierPaymentsDto } from './dto/list-supplier-payments.dto';
import { ReverseSupplierPaymentDto } from './dto/reverse-supplier-payment.dto';
import { searchTerm } from '../../common/utils/list-search';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { supplierPaymentRecordedDefaults } from '../email-notifications/email-notifications.outbound';
import type { SupplierPaymentRecordedEmailContent } from '../../common/mail/transactional-email.templates';
import { formatEmailMoney } from '../../common/mail/email-formatters';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import { assertSupplierBillAction } from '../../common/state-machines/assert-action';
import { assertSupplierBillReversalTransition, assertSupplierBillTransition } from '../../common/state-machines/assert-transition';
import { SupplierBillAction, SupplierPaymentAction } from '../../common/state-machines/document-actions';
import {
  buildDocumentActionAudit,
  buildStatusTransitionAudit,
} from '../../common/state-machines/document-audit';
import { isPhoneAppRequest } from '../../common/context/phone-app-request';

@Injectable()
export class SupplierPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentEmail: DocumentEmailService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  /**
   * A payment's ledger lines: Dr Creditors (the bill's supplier, shop) / Cr Cash or the bank account, or null when the
   * books are not active. On a foreign-currency bill (`fx`, 6.1c) the bank gives the amount at the payment's rate and
   * Creditors comes off at the bill's, the difference a realized exchange gain or loss.
   */
  private async paymentLines(
    tx: Prisma.TransactionClient,
    payment: { shopId: string; amount: Prisma.Decimal; method: string | null },
    supplierId: string,
    fx: { bill: Prisma.Decimal; payment: Prisma.Decimal; settledBefore: Prisma.Decimal } | null = null,
  ): Promise<VoucherLine[] | null> {
    const paidFrom = await this.vouchers.cashOrBankAccount(tx, payment.shopId, payment.method);
    if (!paidFrom) return null;
    if (fx) return foreignPaymentLines(payment, supplierId, paidFrom, { bill: fx.bill, payment: fx.payment }, fx.settledBefore);
    return [
      { key: 'creditors', shopId: payment.shopId, amount: payment.amount, partyType: GlPartyType.SUPPLIER, partyId: supplierId },
      { ...paidFrom, shopId: payment.shopId, amount: payment.amount.neg() },
    ];
  }

  async list(user: RequestUser, query: ListSupplierPaymentsDto = {}) {
    const take = query.take && query.take > 0 ? Math.min(query.take, 100) : 20;
    if (query.shop_id) assertShopScope(user, query.shop_id);
    const where: Prisma.SupplierPaymentWhereInput = { shop: shopListWhere(user) };
    if (query.shop_id) where.shopId = query.shop_id;
    if (query.supplier_bill_id) where.supplierBillId = query.supplier_bill_id;
    if (query.supplier_id) where.supplierBill = { supplierId: query.supplier_id };
    const search = searchTerm(query.search);
    if (search) {
      where.OR = [
        { paymentNumber: { contains: search, mode: 'insensitive' } },
        { reference: { contains: search, mode: 'insensitive' } },
        { supplierBill: { billNumber: { contains: search, mode: 'insensitive' } } },
        { supplierBill: { supplierInvoiceNumber: { contains: search, mode: 'insensitive' } } },
        { supplierBill: { supplier: { supplierName: { contains: search, mode: 'insensitive' } } } },
        // A one-time supplier, by the name on the order billed.
        { supplierBill: { purchaseOrder: { oneTimeSupplierName: { contains: search, mode: 'insensitive' } } } },
      ];
    }
    if (query.date_from || query.date_to) {
      where.paymentDate = {
        ...(query.date_from ? { gte: new Date(query.date_from) } : {}),
        ...(query.date_to ? { lte: new Date(query.date_to) } : {}),
      };
    }
    // A reversed payment used to be deleted; it stays hidden unless asked for.
    if (query.include_reversed !== 'true') where.reversedAt = null;

    const rows = await this.prisma.supplierPayment.findMany({
      where,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      // Newest first; id is the unique tiebreaker that keeps cursor paging stable.
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        paymentNumber: true,
        paymentDate: true,
        amount: true,
        // In the bill's currency, at its own rate (6.1c).
        currency: true,
        fxRateUsed: true,
        method: true,
        reference: true,
        supplierBillId: true,
        shopId: true,
        paymentEntryId: true,
        reversedAt: true,
        supplierBill: {
          select: {
            id: true,
            billNumber: true,
            totalValue: true,
            paidValue: true,
            debitedValue: true,
            tdsAmount: true,
            currency: true,
            fxRateUsed: true,
            supplier: { select: { id: true, supplierCode: true, supplierName: true } },
            purchaseOrder: { select: { oneTimeSupplierName: true } },
          },
        },
      },
    });
    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? items[items.length - 1]?.id ?? null : null;
    // Who was paid stands on the row itself: the supplier, and a one-time supplier by their own name.
    const data = items.map(({ supplierBill: { supplier, purchaseOrder, ...supplierBill }, ...row }) => ({
      ...row,
      supplier,
      oneTimeSupplierName: purchaseOrder?.oneTimeSupplierName ?? null,
      supplierBill,
    }));
    return { data, meta: { nextCursor, limit: take, hasMore } };
  }

  async create(user: RequestUser, dto: CreateSupplierPaymentDto) {
    const amount = roundMoney(asMoney(dto.amount ?? 0));
    assertPositiveMoney(amount, 'Payment amount');

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const idempotencyKey = dto.idempotencyKey;
      // Client-chosen keys are namespaced per tenant, and a replay must still
      // pass the shop check and match the original request.
      const idemScope = user.companyId
        ? `supplier-payment:create:company:${user.companyId}`
        : `supplier-payment:create:user:${user.id}`;
      const cached = await getIdempotentResult<{ paymentId: string }>(tx, idempotencyKey, idemScope);
      if (cached?.paymentId) {
        const prior = await tx.supplierPayment.findUnique({
          where: { id: cached.paymentId },
          include: { supplierBill: { include: { supplier: true } }, shop: true },
        });
        if (prior) {
          assertShopScope(user, prior.shopId);
          // A phone app is also told when the same key names another amount.
          if (prior.supplierBillId !== dto.supplierBillId || (isPhoneAppRequest() && !asMoney(prior.amount).eq(amount))) {
            throw keyReused('Idempotency key was already used for a different payment');
          }
          return prior;
        }
      }

      const bill = await tx.supplierBillHeader.findUnique({ where: { id: dto.supplierBillId } });
      if (!bill) throw new NotFoundException('Supplier bill not found');
      assertShopScope(user, bill.shopId);

      if (bill.status === SupplierBillStatus.VOID) {
        throw new BadRequestException('Cannot pay a voided supplier bill');
      }
      assertSupplierBillAction(bill.status, SupplierBillAction.RECORD_PAYMENT);

      // Supplier returns set against the bill (debit notes) are owed no longer.
      const openBalance = supplierBillOpenBalance(bill);
      assertNonNegativeMoney(openBalance, 'Supplier bill open balance');
      if (amount.gt(openBalance)) {
        throw new BadRequestException(
          `Payment amount exceeds open balance (${openBalance.toString()})`,
        );
      }

      const newPaid = roundMoney(asMoney(bill.paidValue).add(amount));
      // Settled by payments, returns set against it and the TDS it deducted.
      const status = newPaid.add(supplierBillCredits(bill)).greaterThanOrEqualTo(bill.totalValue)
        ? SupplierBillStatus.PAID
        : SupplierBillStatus.PARTIALLY_PAID;

      if (status !== bill.status) {
        assertSupplierBillTransition(bill.status, status);
      }

      const updated = await tx.supplierBillHeader.updateMany({
        where: { id: bill.id, paidValue: bill.paidValue, debitedValue: bill.debitedValue },
        data: {
          paidValue: newPaid,
          status,
          updatedById: user.id,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Supplier bill was modified by another payment. Please retry.',
        );
      }

      // Undated: today in the shop's own calendar, numbered by the moment itself.
      const now = new Date();
      const paymentDate = dto.paymentDate ? new Date(dto.paymentDate) : await shopToday(tx, bill.shopId, now);
      const paymentNumber =
        dto.paymentNumber?.trim() ||
        (await this.numbers.nextConfiguredNumber(tx, {
          shopId: bill.shopId,
          docType: 'SPAY',
          date: dto.paymentDate ? paymentDate : now,
        }));

      // A foreign-currency bill with the books active: the payment has its own rate (given, else the company's on its
      // date, not stale). A bill without a rate is in the base currency (see isForeignDocument).
      const booksCompany = await this.vouchers.activeCompany(tx, bill.shopId);
      const foreign = booksCompany ? isForeignDocument(bill, (await booksFxSettings(tx, booksCompany)).baseCurrency) : false;
      const paymentRate = foreign ? (dto.exchangeRate ? new Prisma.Decimal(dto.exchangeRate) : (await rateFor(tx, booksCompany!, bill.currency!, paymentDate)).rate) : null;

      const payment = await tx.supplierPayment.create({
        data: {
          paymentNumber,
          paymentDate,
          supplierBillId: bill.id,
          shopId: bill.shopId,
          amount,
          // A payment is in the currency of the bill it pays, at its own rate.
          currency: bill.currency,
          fxRateUsed: paymentRate ?? bill.fxRateUsed,
          method: dto.method ?? null,
          reference: dto.reference ?? null,
          remarks: dto.remarks ?? null,
          createdById: user.id,
        },
        include: { supplierBill: { include: { supplier: true } }, shop: true },
      });

      // Books active: Dr Creditors (supplier) / Cr Cash or Bank, on the payment date. On a foreign-currency bill
      // Creditors comes off at the bill's rate for what this payment settles after what was settled before it.
      const settledBefore = asMoney(bill.paidValue).add(supplierBillCredits(bill));
      const lines = await this.paymentLines(tx, payment, bill.supplierId, paymentRate ? { bill: documentRate(bill), payment: paymentRate, settledBefore } : null);
      if (lines) {
        await this.vouchers.post(tx, {
          shopId: payment.shopId,
          sourceType: 'SUPPLIER_PAYMENT',
          sourceId: payment.id,
          sourceEvent: 'POST',
          postingDate: payment.paymentDate,
          reference: payment.paymentNumber,
          description: `Payment ${payment.paymentNumber} to ${payment.supplierBill.supplier.supplierName} for ${bill.billNumber}`,
          createdById: user.id,
          lines,
        });
      }

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'SUPPLIER_PAYMENT',
          entityId: payment.id,
          newValues: {
            paymentNumber: payment.paymentNumber,
            supplierBillId: payment.supplierBillId,
            amount: payment.amount.toString(),
            billStatus: status,
          },
        },
        tx,
      );

      if (status !== bill.status) {
        await this.audit.log(
          buildStatusTransitionAudit({
            companyId: assertCompanyId(user),
            userId: user.id,
            entityType: 'SUPPLIER_BILL',
            entityId: bill.id,
            fromStatus: bill.status,
            toStatus: status,
            reason: 'paymentRecorded',
          }),
          tx,
        );
      }

      await this.audit.log(
        buildDocumentActionAudit({
          companyId: assertCompanyId(user),
          userId: user.id,
          entityType: 'SUPPLIER_PAYMENT',
          entityId: payment.id,
          action: 'RECORD_SUPPLIER_PAYMENT',
          result: 'success',
          detail: {
            supplierBillId: bill.id,
            amount: payment.amount.toString(),
            billStatus: status,
          },
        }),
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
      await this.autoSendSupplierPaymentEmail(user, payment).catch(() => undefined);
      return payment;
    });
  }

  async reverse(user: RequestUser, id: string, dto: ReverseSupplierPaymentDto = {}) {
    const reason = dto.reason?.trim() || null;

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const payment = await tx.supplierPayment.findUnique({
        where: { id },
        include: { supplierBill: true },
      });
      if (!payment) throw new NotFoundException('Supplier payment not found');
      assertShopScope(user, payment.shopId);
      if (payment.reversedAt) throw new ConflictException('Supplier payment is already reversed');
      // Written by a payment entry's allocation, which carries the ledger posting: undo it there.
      if (payment.paymentEntryId) throw new ConflictException('This payment was allocated from a payment entry; unreconcile it on the payment entry instead');

      const bill = payment.supplierBill;
      if (bill.status === SupplierBillStatus.VOID) {
        throw new BadRequestException('Cannot reverse a payment on a voided supplier bill');
      }

      const newPaid = roundMoney(asMoney(bill.paidValue).sub(payment.amount));
      if (newPaid.lt(0)) {
        throw new BadRequestException('Payment reversal would make the bill paid value negative');
      }

      // Back to issued once no payment or return is left (its TDS is not a payment); paid once settled in full.
      const settledBy = newPaid.add(supplierBillCredits(bill));
      const newStatus = newPaid.add(bill.debitedValue).eq(0)
        ? SupplierBillStatus.ISSUED
        : settledBy.greaterThanOrEqualTo(bill.totalValue)
          ? SupplierBillStatus.PAID
          : SupplierBillStatus.PARTIALLY_PAID;

      if (newStatus !== bill.status) {
        assertSupplierBillReversalTransition(bill.status, newStatus);
      }

      const updatedBill = await tx.supplierBillHeader.updateMany({
        where: { id: bill.id, paidValue: bill.paidValue, debitedValue: bill.debitedValue },
        data: {
          paidValue: newPaid,
          status: newStatus,
          updatedById: user.id,
        },
      });
      if (updatedBill.count === 0) {
        throw new ConflictException(
          'Supplier bill was modified concurrently. Refresh and retry the reversal.',
        );
      }

      // Keep the payment and mark it reversed, so its number and history stay
      // and a ledger can post a reversing entry against it. The guard makes a
      // concurrent second reversal fail instead of reducing the bill twice.
      const reversed = await tx.supplierPayment.updateMany({
        where: { id, reversedAt: null },
        data: { reversedAt: new Date(), reversedById: user.id, reversalReason: reason, updatedById: user.id },
      });
      if (reversed.count === 0) throw new ConflictException('Supplier payment is already reversed');

      // Books active: the payment's voucher is reversed (dated today); a payment from before the books is undone
      // against the opening balance instead (Dr Cash or Bank / Cr Creditors), on a foreign-currency bill at its rates.
      const booksCompany = await this.vouchers.activeCompany(tx, payment.shopId);
      const foreign = booksCompany ? isForeignDocument(bill, (await booksFxSettings(tx, booksCompany)).baseCurrency) : false;
      const lines = await this.paymentLines(
        tx,
        payment,
        bill.supplierId,
        foreign ? { bill: documentRate(bill), payment: documentRate(payment), settledBefore: newPaid.add(supplierBillCredits(bill)) } : null,
      );
      if (lines) {
        await this.vouchers.reverseOrMirror(tx, {
          shopId: payment.shopId,
          sourceType: 'SUPPLIER_PAYMENT',
          sourceId: payment.id,
          originalEvent: 'POST',
          event: 'REVERSE',
          reference: payment.paymentNumber,
          description: `Payment ${payment.paymentNumber} reversed${reason ? `: ${reason}` : ''}`.slice(0, 500),
          createdById: user.id,
          lines,
        });
      }

      if (newStatus !== bill.status) {
        await this.audit.log(
          buildStatusTransitionAudit({
            companyId: assertCompanyId(user),
            userId: user.id,
            entityType: 'SUPPLIER_BILL',
            entityId: bill.id,
            fromStatus: bill.status,
            toStatus: newStatus,
            reason: reason ?? 'paymentReversed',
          }),
          tx,
        );
      }

      await this.audit.log(
        buildDocumentActionAudit({
          companyId: assertCompanyId(user),
          userId: user.id,
          entityType: 'SUPPLIER_PAYMENT',
          entityId: payment.id,
          action: SupplierPaymentAction.REVERSE,
          result: 'success',
          detail: {
            supplierBillId: bill.id,
            amount: payment.amount.toString(),
            reason,
            billStatus: newStatus,
            paidValue: newPaid.toString(),
          },
        }),
        tx,
      );

      return {
        ok: true,
        reversedPaymentId: payment.id,
        supplierBillId: bill.id,
        paidValue: newPaid.toString(),
        status: newStatus,
      };
    });
  }

  async get(user: RequestUser, id: string) {
    const payment = await this.prisma.supplierPayment.findUnique({
      where: { id },
      include: { supplierBill: { include: { supplier: true } }, shop: true },
    });
    if (!payment) throw new NotFoundException('Supplier payment not found');
    assertShopScope(user, payment.shopId);
    return payment;
  }

  async sendToSupplier(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const payment = await this.get(user, id);
    if (payment.reversedAt) throw new BadRequestException('A reversed payment cannot be sent to the supplier');
    const supplier = payment.supplierBill.supplier;
    const recipient = documentRecipient(
      supplier.email,
      options,
      `Supplier email is missing for "${supplier.supplierName}". Add an email on the supplier record and try again.`,
    );

    const shop = await this.prisma.shop.findUnique({
      where: { id: payment.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) {
      throw new BadRequestException('Shop not linked to a company');
    }

    const content = this.buildSupplierPaymentEmailContent(payment, shop.company?.companyName ?? 'Company');
    const defaults = supplierPaymentRecordedDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      payment.shopId,
      'supplier_payment_recorded',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Supplier payment email notifications are disabled in settings.');
    }

    const trigger = options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL;
    return this.documentEmail.sendSupplierPaymentEmail(user, {
      ...sendExtras(options, { supplierId: payment.supplierBill.supplierId }),
      paymentId: id,
      companyId: shop.companyId,
      shopId: payment.shopId,
      recipient,
      content,
      prepared,
      documentNumber: payment.paymentNumber,
      trigger,
    });
  }

  private buildSupplierPaymentEmailContent(
    payment: {
      paymentNumber: string;
      amount: Prisma.Decimal;
      supplierBill: {
        billNumber: string;
        totalValue: Prisma.Decimal;
        paidValue: Prisma.Decimal;
        debitedValue?: Prisma.Decimal;
        tdsAmount?: Prisma.Decimal;
        supplier: { supplierName: string };
      };
    },
    companyName: string,
  ): SupplierPaymentRecordedEmailContent {
    const balance = Number(supplierBillOpenBalance(payment.supplierBill));
    return {
      supplierName: payment.supplierBill.supplier.supplierName,
      billNumber: payment.supplierBill.billNumber,
      paymentNumber: payment.paymentNumber,
      amountPaid: formatEmailMoney(payment.amount),
      balanceDue: formatEmailMoney(Math.max(balance, 0)),
      paymentType: balance <= 0 ? 'Full' : 'Partial',
      companyName,
    };
  }

  private async autoSendSupplierPaymentEmail(
    user: RequestUser,
    payment: {
      id: string;
      paymentNumber: string;
      amount: Prisma.Decimal;
      shopId: string;
      supplierBill: {
        billNumber: string;
        totalValue: Prisma.Decimal;
        paidValue: Prisma.Decimal;
        debitedValue?: Prisma.Decimal;
        tdsAmount?: Prisma.Decimal;
        supplier: { supplierName: string; email: string | null };
      };
    },
  ) {
    const recipient = payment.supplierBill.supplier.email?.trim();
    if (!recipient) return;

    const shop = await this.prisma.shop.findUnique({
      where: { id: payment.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) return;

    const content = this.buildSupplierPaymentEmailContent(payment, shop.company?.companyName ?? 'Company');
    const defaults = supplierPaymentRecordedDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      payment.shopId,
      'supplier_payment_recorded',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) return;

    await this.documentEmail.sendSupplierPaymentEmail(user, {
      paymentId: payment.id,
      companyId: shop.companyId,
      shopId: payment.shopId,
      recipient,
      content,
      prepared,
      documentNumber: payment.paymentNumber,
      trigger: DocumentEmailTrigger.AUTO,
    });
  }
}
