import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, DocumentEmailTrigger, GlPartyType, PaymentAllocationDocType, Prisma, SupplierBillStatus } from '@prisma/client';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import { DocumentTermsService } from '../accounting/posting/document-terms.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertCompanyId } from '../../common/utils/assert-company-id';
import {
  assertShopScope,
  assertSupplierInTenant,
  shopListWhere,
} from '../../common/utils/shop-scope';
import { assertNonNegativeMoney, roundMoney } from '../../common/utils/money';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { CreateBillFromGoodsReceiptDto, CreateStandaloneSupplierBillDto, CreateSupplierBillDto } from './dto/create-supplier-bill.dto';
import { billVoucherLines, buildBillLines, supplierInvoiceKey } from './supplier-bill-lines';
import { documentTaxTemplate, templateAccounts } from '../accounting/tax/document-tax';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { supplierBillIssuedDefaults } from '../email-notifications/email-notifications.outbound';
import type { SupplierBillIssuedEmailContent } from '../../common/mail/transactional-email.templates';
import { formatEmailDate, formatEmailMoney } from '../../common/mail/email-formatters';
import { DocumentEmailService } from '../document-email/document-email.service';
import { assertGrAction, assertSupplierBillAction } from '../../common/state-machines/assert-action';
import { GrAction, SupplierBillAction } from '../../common/state-machines/document-actions';
import {
  buildDocumentActionAudit,
  buildStatusTransitionAudit,
} from '../../common/state-machines/document-audit';
import { assertSupplierBillMutationAllowed, grHasOpenBill } from '../../common/utils/procurement-downstream';
import { assertSupplierBillTransition } from '../../common/state-machines/assert-transition';
import { VoidSupplierBillDto } from './dto/void-supplier-bill.dto';

export type SupplierBillListQuery = {
  shop_id?: string;
  status?: SupplierBillStatus;
  supplier_id?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
  take?: number;
};

@Injectable()
export class SupplierBillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentEmail: DocumentEmailService,
    private readonly vouchers: DocumentVoucherService,
    private readonly terms: DocumentTermsService,
  ) {}

  /** The supplier's invoice number and date, and the key that records that number once for the supplier. */
  private supplierInvoice(supplierId: string, dto: CreateSupplierBillDto) {
    const supplierInvoiceNumber = dto.supplierInvoiceNumber?.trim() || null;
    return {
      supplierInvoiceNumber,
      supplierInvoiceDate: dto.supplierInvoiceDate ? new Date(dto.supplierInvoiceDate) : null,
      supplierInvoiceKey: supplierInvoiceKey(supplierId, supplierInvoiceNumber),
    };
  }

  /** One supplier invoice number, one live bill: refuses a number this supplier's live bills already have. */
  private async assertInvoiceNumberFree(tx: Prisma.TransactionClient, key: string | null, number: string | null) {
    if (!key) return;
    const existing = await tx.supplierBillHeader.findUnique({ where: { supplierInvoiceKey: key }, select: { billNumber: true } });
    if (existing) throw new ConflictException(`Supplier invoice ${number} is already recorded as bill ${existing.billNumber}`);
  }

  /** The same, for two creates racing past the check: the unique key refuses the second. */
  private duplicateInvoice(error: unknown, dto: CreateSupplierBillDto): never {
    if (dto.supplierInvoiceNumber && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException(`Supplier invoice ${dto.supplierInvoiceNumber.trim()} is already recorded for this supplier`);
    }
    throw error;
  }

  async list(user: RequestUser, query: SupplierBillListQuery = {}) {
    const take = clampTake(query.take);
    if (query.shop_id) assertShopScope(user, query.shop_id);

    const where: Prisma.SupplierBillHeaderWhereInput = {
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
    };
    if (query.status) where.status = query.status;
    if (query.supplier_id) where.supplierId = query.supplier_id;
    if (query.date_from || query.date_to) {
      where.billDate = {};
      if (query.date_from) where.billDate.gte = new Date(query.date_from);
      if (query.date_to) where.billDate.lte = new Date(query.date_to);
    }

    const rows = await this.prisma.supplierBillHeader.findMany({
      where,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ billDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        billNumber: true,
        billDate: true,
        dueDate: true,
        status: true,
        totalValue: true,
        paidValue: true,
        supplierInvoiceNumber: true,
        supplierInvoiceDate: true,
        purchaseOrderId: true,
        goodsReceiptId: true,
        shopId: true,
        supplierId: true,
        supplier: { select: { id: true, supplierCode: true, supplierName: true } },
        purchaseOrder: { select: { poNumber: true } },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  }

  async get(user: RequestUser, id: string) {
    const bill = await this.prisma.supplierBillHeader.findUnique({
      where: { id },
      include: {
        supplier: true,
        purchaseOrder: true,
        goodsReceipt: true,
        items: { include: { product: true, account: { select: { id: true, code: true, name: true } } }, orderBy: { lineNo: 'asc' } },
        // Reversed payments no longer count against the bill.
        payments: { where: { reversedAt: null } },
      },
    });
    if (!bill) throw new NotFoundException('Supplier bill not found');
    assertShopScope(user, bill.shopId);
    return bill;
  }

  async createFromGoodsReceipt(
    user: RequestUser,
    goodsReceiptId: string,
    dto: CreateBillFromGoodsReceiptDto = {},
  ) {
    const bill = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'gr-bill:' + goodsReceiptId}::text))`;

      const gr = await tx.goodsReceiptHeader.findUnique({
        where: { id: goodsReceiptId },
        include: {
          items: true,
          purchaseOrder: true,
          supplierBills: { select: { id: true, status: true } },
          shop: { select: { id: true, companyId: true } },
        },
      });
      if (!gr) throw new NotFoundException('Goods receipt not found');
      assertShopScope(user, gr.shopId);

      assertGrAction(gr.status, GrAction.CREATE_BILL);

      if (await grHasOpenBill(tx, gr.id)) {
        throw new ConflictException('This goods receipt has already been billed');
      }

      if (!gr.items.length) {
        throw new BadRequestException('Goods receipt has no line items');
      }

      const companyId = gr.shop.companyId;
      if (!companyId) {
        throw new BadRequestException('Shop not linked to a company');
      }

      let supplierId = dto.supplierId;
      if (supplierId) {
        const supplier = await tx.supplier.findUnique({
          where: { id: supplierId },
          select: { companyId: true },
        });
        if (!supplier) throw new NotFoundException('Supplier not found');
        assertSupplierInTenant(user, supplier.companyId);
      } else {
        const supplierName = gr.supplierName.trim();
        const supplier = await tx.supplier.findFirst({
          where: {
            companyId,
            deletedAt: null,
            supplierName: { equals: supplierName, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (!supplier) {
          throw new BadRequestException(
            `Supplier "${supplierName}" not found. Provide supplierId in the request body.`,
          );
        }
        supplierId = supplier.id;
      }

      const billDate = dto.billDate ? new Date(dto.billDate) : gr.grDate;
      // The supplier's prices where their invoice differs from the receipt; the difference is the bill's variance.
      const costOf = new Map((dto.lineCosts ?? []).map((c) => [c.grItemId, new Prisma.Decimal(c.unitCost)]));
      for (const grItemId of costOf.keys()) {
        if (!gr.items.some((item) => item.id === grItemId)) throw new BadRequestException('A supplier price names a line that is not on this goods receipt');
      }
      const lines = gr.items.map((item) => {
        const unitCost = costOf.get(item.id) ?? item.purchaseRate;
        const lineValue = costOf.has(item.id) ? roundMoney(unitCost.mul(item.quantity)) : item.lineValue;
        return { item, unitCost, lineValue };
      });
      const receiptValue = roundMoney(gr.items.reduce((sum, item) => sum.add(item.lineValue), new Prisma.Decimal(0)));
      const totalValue = roundMoney(lines.reduce((sum, l) => sum.add(l.lineValue), new Prisma.Decimal(0)));
      assertNonNegativeMoney(totalValue, 'Supplier bill total');
      const varianceAmount = roundMoney(totalValue.sub(receiptValue));
      if (varianceAmount.gt(0)) {
        const settings = await tx.accountingSettings.findUnique({ where: { companyId }, select: { overBillingPercent: true } });
        const allowance = settings?.overBillingPercent ?? new Prisma.Decimal(0);
        const ceiling = roundMoney(receiptValue.mul(allowance.add(100)).div(100));
        if (totalValue.gt(ceiling)) {
          throw new BadRequestException(
            `The bill comes to ${totalValue.toFixed(2)}, more than the receipt's ${receiptValue.toFixed(2)}${allowance.gt(0) ? ` plus the ${allowance.toFixed(2)}% allowed` : ''}`,
          );
        }
      }
      const invoice = this.supplierInvoice(supplierId, dto);
      await this.assertInvoiceNumberFree(tx, invoice.supplierInvoiceKey, invoice.supplierInvoiceNumber);

      const billNumber =
        dto.billNumber?.trim() ||
        (await this.numbers.nextConfiguredNumber(tx, {
          shopId: gr.shopId,
          docType: 'SBILL',
          date: billDate,
        }));

      const bill = await tx.supplierBillHeader.create({
        data: {
          billNumber,
          billDate,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          shopId: gr.shopId,
          supplierId,
          purchaseOrderId: gr.purchaseOrderId,
          goodsReceiptId: gr.id,
          status: SupplierBillStatus.ISSUED,
          totalValue,
          taxableValue: totalValue,
          varianceAmount,
          ...invoice,
          paidValue: new Prisma.Decimal(0),
          remarks: dto.remarks ?? null,
          createdById: user.id,
          items: {
            create: lines.map(({ item, unitCost, lineValue }, index) => ({
              lineNo: index + 1,
              productId: item.productId,
              quantity: item.quantity,
              uom: item.uom,
              unitCost,
              taxableValue: lineValue,
              lineValue,
            })),
          },
        },
        include: {
          supplier: true,
          purchaseOrder: true,
          goodsReceipt: true,
          items: { include: { product: true } },
        },
      });

      // Its payment schedule from its terms (named here, else the supplier's, else the company's); the last
      // instalment is its due date unless one was given.
      const scheduledDue = await this.terms.applySchedule(tx, {
        shopId: bill.shopId,
        partyType: GlPartyType.SUPPLIER,
        partyId: bill.supplierId,
        documentType: PaymentAllocationDocType.SUPPLIER_BILL,
        documentId: bill.id,
        documentDate: bill.billDate,
        total: bill.totalValue,
        templateId: dto.paymentTermsTemplateId,
      });
      if (scheduledDue && !dto.dueDate) {
        await tx.supplierBillHeader.update({ where: { id: bill.id }, data: { dueDate: scheduledDue } });
        bill.dueDate = scheduledDue;
      }

      // Books active: the bill clears what its goods receipt put into Stock Received But Not Billed (at the
      // receipt's value), any difference in the supplier's prices goes to Purchase Price Variance, and the
      // debt to the supplier is the bill total.
      await this.vouchers.post(tx, {
        shopId: bill.shopId,
        sourceType: 'SUPPLIER_BILL',
        sourceId: bill.id,
        sourceEvent: 'POST',
        postingDate: bill.billDate,
        reference: bill.billNumber,
        description: `Supplier bill ${bill.billNumber} from ${bill.supplier.supplierName}`,
        createdById: user.id,
        lines: billVoucherLines(bill),
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'SUPPLIER_BILL',
          entityId: bill.id,
          newValues: {
            billNumber: bill.billNumber,
            supplierId: bill.supplierId,
            totalValue: bill.totalValue.toString(),
            goodsReceiptId: bill.goodsReceiptId,
            purchaseOrderId: bill.purchaseOrderId,
            status: bill.status,
          },
        },
        tx,
      );
      await this.audit.log(
        buildStatusTransitionAudit({
          companyId: assertCompanyId(user),
          userId: user.id,
          entityType: 'SUPPLIER_BILL',
          entityId: bill.id,
          fromStatus: SupplierBillStatus.DRAFT,
          toStatus: SupplierBillStatus.ISSUED,
          reason: 'createFromGoodsReceipt',
          action: AuditAction.POST,
        }),
        tx,
      );
      await this.audit.log(
        buildDocumentActionAudit({
          companyId: assertCompanyId(user),
          userId: user.id,
          entityType: 'SUPPLIER_BILL',
          entityId: bill.id,
          action: 'CREATE_BILL_FROM_GR',
          result: 'success',
          detail: { goodsReceiptId: gr.id, varianceAmount: varianceAmount.toFixed(2) },
        }),
        tx,
      );

      return bill;
    }).catch((error: unknown) => this.duplicateInvoice(error, dto));

    await this.autoSendSupplierBillEmail(user, bill).catch(() => undefined);
    return bill;
  }

  /**
   * A bill without a goods receipt (services, expenses, assets): lines charged
   * to accounts, with input GST split by the supplier's and shop's states.
   * Books active: Dr each line's account and Input CGST/SGST/IGST / Cr Creditors.
   */
  async create(user: RequestUser, dto: CreateStandaloneSupplierBillDto) {
    const bill = await this.prisma.$transaction(async (tx) => {
      const shopId = dto.shopId ?? user.shopId;
      if (!shopId) throw new BadRequestException('Choose the shop the bill is for');
      assertShopScope(user, shopId);
      const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
      if (!shop?.companyId) throw new BadRequestException('Shop not linked to a company');
      const supplier = await tx.supplier.findUnique({ where: { id: dto.supplierId }, select: { companyId: true, deletedAt: true, taxId: true } });
      if (!supplier || supplier.deletedAt) throw new NotFoundException('Supplier not found');
      assertSupplierInTenant(user, supplier.companyId);
      if (supplier.companyId !== shop.companyId) throw new BadRequestException('The supplier belongs to another company');

      const books = await tx.accountingSettings.findUnique({ where: { companyId: shop.companyId }, select: { status: true } });
      const { rows, totals, supplyType } = await buildBillLines(tx, { shopId, supplierId: dto.supplierId, items: dto.items, requireAccounts: books?.status === 'ACTIVE' });
      // The purchase tax template the rules pick for it (as its GST was charged): its accounts take the input tax.
      const tax = await documentTaxTemplate(tx, shopId, { kind: 'PURCHASE', partyGstin: supplier.taxId, supply: supplyType });
      assertNonNegativeMoney(totals.totalValue, 'Supplier bill total');
      const invoice = this.supplierInvoice(dto.supplierId, dto);
      await this.assertInvoiceNumberFree(tx, invoice.supplierInvoiceKey, invoice.supplierInvoiceNumber);

      const billDate = dto.billDate ? new Date(dto.billDate) : new Date();
      const billNumber = dto.billNumber?.trim() || (await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'SBILL', date: billDate }));
      const created = await tx.supplierBillHeader.create({
        data: {
          billNumber,
          billDate,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          shopId,
          supplierId: dto.supplierId,
          status: SupplierBillStatus.ISSUED,
          ...totals,
          ...invoice,
          paidValue: new Prisma.Decimal(0),
          remarks: dto.remarks ?? null,
          taxTemplateId: tax.templateId,
          createdById: user.id,
          items: { create: rows },
        },
        include: { supplier: true, purchaseOrder: true, goodsReceipt: true, items: { include: { product: true }, orderBy: { lineNo: 'asc' } } },
      });

      const scheduledDue = await this.terms.applySchedule(tx, {
        shopId,
        partyType: GlPartyType.SUPPLIER,
        partyId: dto.supplierId,
        documentType: PaymentAllocationDocType.SUPPLIER_BILL,
        documentId: created.id,
        documentDate: billDate,
        total: totals.totalValue,
        templateId: dto.paymentTermsTemplateId,
      });
      if (scheduledDue && !dto.dueDate) {
        await tx.supplierBillHeader.update({ where: { id: created.id }, data: { dueDate: scheduledDue } });
        created.dueDate = scheduledDue;
      }

      await this.vouchers.post(tx, {
        shopId,
        sourceType: 'SUPPLIER_BILL',
        sourceId: created.id,
        sourceEvent: 'POST',
        postingDate: billDate,
        reference: created.billNumber,
        description: `Supplier bill ${created.billNumber} from ${created.supplier.supplierName}`,
        createdById: user.id,
        lines: () => Promise.resolve(billVoucherLines(created, tax.accounts)),
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'SUPPLIER_BILL',
          entityId: created.id,
          newValues: { billNumber: created.billNumber, supplierId: created.supplierId, totalValue: created.totalValue.toFixed(2), supplierInvoiceNumber: created.supplierInvoiceNumber, lines: rows.length },
        },
        tx,
      );
      return created;
    }).catch((error: unknown) => this.duplicateInvoice(error, dto));

    await this.autoSendSupplierBillEmail(user, bill).catch(() => undefined);
    return bill;
  }

  async sendToSupplier(user: RequestUser, id: string, options?: { resend?: boolean }) {
    const bill = await this.get(user, id);
    assertSupplierBillAction(bill.status, SupplierBillAction.SEND);
    const recipient = bill.supplier.email?.trim();
    if (!recipient) {
      throw new BadRequestException(
        `Supplier email is missing for "${bill.supplier.supplierName}". Add an email on the supplier record and try again.`,
      );
    }

    const shop = await this.prisma.shop.findUnique({
      where: { id: bill.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) {
      throw new BadRequestException('Shop not linked to a company');
    }

    const content = this.buildSupplierBillEmailContent(bill, shop.company?.companyName ?? 'Company');
    const defaults = supplierBillIssuedDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      bill.shopId,
      'supplier_bill_issued',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Supplier bill email notifications are disabled in settings.');
    }

    const trigger = options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL;
    const result = await this.documentEmail.sendSupplierBillEmail(user, {
      billId: id,
      companyId: shop.companyId,
      shopId: bill.shopId,
      recipient,
      content,
      prepared,
      documentNumber: bill.billNumber,
      trigger,
    });

    await this.audit.log(
      buildDocumentActionAudit({
        companyId: assertCompanyId(user),
        userId: user.id,
        entityType: 'SUPPLIER_BILL',
        entityId: id,
        action: options?.resend ? 'RESEND_SUPLIER_BILL' : 'SEND_SUPPLIER_BILL',
        result: 'success',
        detail: { recipient, queued: result.queued ?? false },
      }),
    );

    return result;
  }

  async voidBill(user: RequestUser, id: string, dto: VoidSupplierBillDto = {}) {
    const bill = await this.get(user, id);
    if (bill.status === SupplierBillStatus.VOID) return bill;

    assertSupplierBillAction(bill.status, SupplierBillAction.VOID);
    await assertSupplierBillMutationAllowed(this.prisma, { billId: id, action: 'void' });
    assertSupplierBillTransition(bill.status, SupplierBillStatus.VOID);

    const reason = dto.reason?.trim() || null;

    return this.prisma.$transaction(async (tx) => {
      const transitioned = await tx.supplierBillHeader.updateMany({
        where: {
          id,
          status: SupplierBillStatus.ISSUED,
          paidValue: new Prisma.Decimal(0),
        },
        data: {
          status: SupplierBillStatus.VOID,
          // A voided bill no longer holds its supplier invoice number, so the invoice can be entered again.
          supplierInvoiceKey: null,
          updatedById: user.id,
          ...(reason ? { remarks: reason } : {}),
        },
      });
      if (transitioned.count === 0) {
        throw new BadRequestException(
          'Only unpaid issued supplier bills can be voided',
        );
      }

      const updated = await tx.supplierBillHeader.findUniqueOrThrow({
        where: { id },
        include: {
          supplier: true,
          purchaseOrder: true,
          goodsReceipt: true,
          items: { include: { product: true } },
        },
      });

      // Books active: the bill's voucher is reversed (dated today); a bill from before the books is undone
      // against the opening balance instead (Dr Creditors / Cr Stock Received But Not Billed).
      await this.vouchers.reverseOrMirror(tx, {
        shopId: updated.shopId,
        sourceType: 'SUPPLIER_BILL',
        sourceId: updated.id,
        originalEvent: 'POST',
        event: 'VOID',
        reference: updated.billNumber,
        description: `Supplier bill ${updated.billNumber} voided${reason ? `: ${reason}` : ''}`.slice(0, 500),
        createdById: user.id,
        lines: async () => billVoucherLines(updated, await templateAccounts(tx, updated.taxTemplateId)),
      });

      await this.audit.log(
        buildStatusTransitionAudit({
          companyId: assertCompanyId(user),
          userId: user.id,
          entityType: 'SUPPLIER_BILL',
          entityId: id,
          fromStatus: SupplierBillStatus.ISSUED,
          toStatus: SupplierBillStatus.VOID,
          reason,
        }),
        tx,
      );
      await this.audit.log(
        buildDocumentActionAudit({
          companyId: assertCompanyId(user),
          userId: user.id,
          entityType: 'SUPPLIER_BILL',
          entityId: id,
          action: 'VOID_SUPPLIER_BILL',
          result: 'success',
          detail: { reason },
        }),
        tx,
      );

      return updated;
    });
  }

  private buildSupplierBillEmailContent(
    bill: {
      billNumber: string;
      billDate: Date;
      dueDate: Date | null;
      totalValue: Prisma.Decimal;
      supplier: { supplierName: string };
      purchaseOrder?: { poNumber: string } | null;
    },
    companyName: string,
  ): SupplierBillIssuedEmailContent {
    return {
      supplierName: bill.supplier.supplierName,
      billNumber: bill.billNumber,
      billDate: formatEmailDate(bill.billDate),
      dueDate: formatEmailDate(bill.dueDate),
      totalAmount: formatEmailMoney(bill.totalValue),
      poNumber: bill.purchaseOrder?.poNumber ?? '—',
      companyName,
    };
  }

  private async autoSendSupplierBillEmail(
    user: RequestUser,
    bill: {
      id: string;
      shopId: string;
      billNumber: string;
      billDate: Date;
      dueDate: Date | null;
      totalValue: Prisma.Decimal;
      supplier: { supplierName: string; email: string | null };
      purchaseOrder?: { poNumber: string } | null;
    },
  ) {
    const recipient = bill.supplier.email?.trim();
    if (!recipient) return;

    const shop = await this.prisma.shop.findUnique({
      where: { id: bill.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) return;

    const content = this.buildSupplierBillEmailContent(bill, shop.company?.companyName ?? 'Company');
    const defaults = supplierBillIssuedDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      bill.shopId,
      'supplier_bill_issued',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) return;

    await this.documentEmail.sendSupplierBillEmail(user, {
      billId: bill.id,
      companyId: shop.companyId,
      shopId: bill.shopId,
      recipient,
      content,
      prepared,
      documentNumber: bill.billNumber,
      trigger: DocumentEmailTrigger.AUTO,
    });
  }
}
