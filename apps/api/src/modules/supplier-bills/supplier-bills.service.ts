import { companyPricesIncludeTax } from '../../common/gst/prices-include-tax';
import { ONE_TIME_SUPPLIER_SELECT } from '../../common/utils/casual-parties';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, DeferredKind, DocumentEmailTrigger, GlPartyType, PaymentAllocationDocType, Prisma, SupplierBillStatus } from '@prisma/client';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import { DocumentTermsService } from '../accounting/posting/document-terms.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertCompanyId } from '../../common/utils/assert-company-id';
import {
  assertShopScope,
  assertSupplierInTenant,
  requireCompanyId,
  shopListWhere,
} from '../../common/utils/shop-scope';
import { assertNonNegativeMoney, roundMoney } from '../../common/utils/money';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { shopToday } from '../../common/utils/tenant-today';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { CreateBillFromGoodsReceiptDto, CreateStandaloneSupplierBillDto, CreateSupplierBillDto } from './dto/create-supplier-bill.dto';
import { documentDimensions, tagged } from '../accounting/dimensions/dimension-rules';
import { assertNoGstOnImportedGoods, billIsImport, billLineAccounts, billLineCost, billVoucherLines, blockedInputTax, buildBillLines, buildReceiptBillLines, foreignBillVoucherLines, supplierInvoiceKey } from './supplier-bill-lines';
import { DeferredService } from '../accounting/deferred/deferred.service';
import { BudgetControlService } from '../accounting/budgets/budget-control.service';
import { baseCurrencyForShop, normalizeCurrencyCode } from '../../common/utils/base-currency';
import { rateFor } from '../accounting/fx/rate-for';
import { documentTaxTemplate, templateAccounts } from '../../common/tax/document-tax';
import { assertTdsNotOnChallan, billTds, type BillTds } from '../../common/tax/tds-deduction';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { supplierBillIssuedDefaults } from '../email-notifications/email-notifications.outbound';
import type { SupplierBillIssuedEmailContent } from '../../common/mail/transactional-email.templates';
import { formatEmailDate, formatEmailMoney } from '../../common/mail/email-formatters';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import { assertGrAction, assertSupplierBillAction } from '../../common/state-machines/assert-action';
import { GrAction, SupplierBillAction } from '../../common/state-machines/document-actions';
import {
  buildDocumentActionAudit,
  buildStatusTransitionAudit,
} from '../../common/state-machines/document-audit';
import { assertSupplierBillMutationAllowed, grHasOpenBill } from '../../common/utils/procurement-downstream';
import { assertSupplierBillTransition } from '../../common/state-machines/assert-transition';
import { assertEntryDecimals } from '../../common/utils/entry-decimals';
import { VoidSupplierBillDto } from './dto/void-supplier-bill.dto';

export type SupplierBillListQuery = {
  shop_id?: string;
  status?: SupplierBillStatus;
  unpaid?: boolean;
  supplier_id?: string;
  purchase_order_id?: string;
  goods_receipt_id?: string;
  search?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
  take?: number;
};

/** The columns a bill keeps of its TDS (none when no section applied). */
function tdsColumns(tds: BillTds | null) {
  return {
    tdsSectionId: tds?.sectionId ?? null,
    tdsCertificateId: tds?.certificateId ?? null,
    tdsBase: tds?.base ?? new Prisma.Decimal(0),
    tdsRate: tds?.rate ?? new Prisma.Decimal(0),
    tdsAmount: tds?.amount ?? new Prisma.Decimal(0),
    tdsAdvanceBase: tds?.advanceBase ?? new Prisma.Decimal(0),
  };
}

/**
 * No TDS on an import (slice 9.4): payments to a supplier outside India are under section 195, which is not covered yet,
 * so a section asked for is refused, as on a bill in a foreign currency, and the supplier's own section is not applied.
 */
function assertNoTdsOnImport(dto: { tdsSectionId?: string | null }, isImport: boolean): void {
  if (isImport && dto.tdsSectionId) throw new BadRequestException('TDS is not deducted on an import: payments to suppliers abroad (section 195) are not covered yet');
}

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
    private readonly deferred: DeferredService,
    private readonly budgets: BudgetControlService,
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

  /**
   * The bill an earlier request with this idempotency key made (refused if the key came with a different request),
   * else null.
   */
  private async priorBill(tx: Prisma.TransactionClient, user: RequestUser, key: string | undefined, scope: string, fingerprint: string) {
    const prior = await getIdempotentResult<{ billId: string; fingerprint?: string }>(tx, key, scope);
    assertIdempotentPayload(prior, fingerprint);
    if (!prior?.billId) return null;
    const bill = await tx.supplierBillHeader.findUnique({
      where: { id: prior.billId },
      include: { supplier: true, purchaseOrder: true, goodsReceipt: true, items: { include: { product: true }, orderBy: { lineNo: 'asc' } } },
    });
    if (bill) assertShopScope(user, bill.shopId);
    return bill;
  }

  /**
   * The accounts a bill's lines can be charged to, for those who make bills without the chart of accounts
   * (accounting:read). booksActive: every line must then name one.
   */
  async lineAccounts(user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.prisma.$transaction(async (tx) => {
      const books = await tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
      return { booksActive: books?.status === 'ACTIVE', accounts: await billLineAccounts(tx, companyId) };
    });
  }

  /** The payment terms a bill can name. */
  paymentTerms(user: RequestUser) {
    return this.terms.inUse(this.prisma, requireCompanyId(user));
  }

  async list(user: RequestUser, query: SupplierBillListQuery = {}) {
    const take = clampTake(query.take);
    if (query.shop_id) assertShopScope(user, query.shop_id);

    const where: Prisma.SupplierBillHeaderWhereInput = {
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
    };
    if (query.status) where.status = query.status;
    // Beside `status`, not in its place: both asked for means both hold.
    if (query.unpaid) where.AND = [{ status: { in: [SupplierBillStatus.ISSUED, SupplierBillStatus.PARTIALLY_PAID] } }];
    if (query.supplier_id) where.supplierId = query.supplier_id;
    if (query.purchase_order_id) where.purchaseOrderId = query.purchase_order_id;
    if (query.goods_receipt_id) where.goodsReceiptId = query.goods_receipt_id;
    const term = query.search?.trim();
    if (term) {
      where.OR = [
        { billNumber: { contains: term, mode: 'insensitive' } },
        { supplierInvoiceNumber: { contains: term, mode: 'insensitive' } },
        { supplier: { supplierName: { contains: term, mode: 'insensitive' } } },
        // A one-time supplier, by the name on the order billed.
        { purchaseOrder: { oneTimeSupplierName: { contains: term, mode: 'insensitive' } } },
      ];
    }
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
        // Supplier returns set against it (what is still owed = total − paid − debited − TDS).
        debitedValue: true,
        // Amounts are in the bill's currency; a payment on a foreign-currency bill asks for its rate (6.1c).
        currency: true,
        fxRateUsed: true,
        supplierInvoiceNumber: true,
        supplierInvoiceDate: true,
        tdsAmount: true,
        purchaseOrderId: true,
        goodsReceiptId: true,
        shopId: true,
        supplierId: true,
        supplier: { select: { id: true, supplierCode: true, supplierName: true } },
        // A bill for a one-time supplier's order shows the seller's own name.
        purchaseOrder: { select: { poNumber: true, ...ONE_TIME_SUPPLIER_SELECT } },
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
        // An import of goods (slice 9.4): the bills of entry its goods cleared customs on.
        billsOfEntry: { select: { id: true, number: true, date: true, portCode: true, customsDuty: true, igst: true, cess: true, totalAmount: true, status: true }, orderBy: { date: 'asc' } },
      },
    });
    if (!bill) throw new NotFoundException('Supplier bill not found');
    assertShopScope(user, bill.shopId);
    return bill;
  }

  /**
   * A bill's currency and rate (accounting roadmap 6.1c). A currency other than the base takes the rate given, else the
   * company's rate on the bill date (refused when there is none or it is stale), whether or not the books are active.
   * Such a bill deducts no TDS (payments abroad, section 195, are not covered yet), and is an import unless the request says
   * otherwise (slice 9.4).
   * The base currency is kept as no currency.
   */
  private async billCurrency(
    tx: Prisma.TransactionClient,
    args: { shopId: string; companyId: string; dto: CreateSupplierBillDto; billDate: Date },
  ): Promise<{ base: string; currency: string | null; rate: Prisma.Decimal | null }> {
    const base = await baseCurrencyForShop(tx, args.shopId);
    const currency = normalizeCurrencyCode(args.dto.currency);
    if (!currency || currency === base) return { base, currency: null, rate: null };
    if (args.dto.tdsSectionId) throw new BadRequestException(`TDS is not deducted on a bill in ${currency}: payments to suppliers abroad (section 195) are not covered yet`);
    const rate = args.dto.exchangeRate ? new Prisma.Decimal(args.dto.exchangeRate) : (await rateFor(tx, args.companyId, currency, args.billDate)).rate;
    return { base, currency, rate };
  }

  /**
   * A bill from a goods receipt, worked out without saving it: the supplier, the lines with their GST,
   * the totals, the variance against the receipt and the over-billing check, and the purchase tax
   * template. createFromGoodsReceipt saves exactly this, and previewFromGoodsReceipt returns it.
   */
  private async receiptBill(tx: Prisma.TransactionClient, user: RequestUser, goodsReceiptId: string, dto: CreateBillFromGoodsReceiptDto) {
    const gr = await tx.goodsReceiptHeader.findUnique({
      where: { id: goodsReceiptId },
      include: {
        items: { include: { product: { select: { productCode: true, description: true, hsnCode: true, gstRate: true } } } },
        purchaseOrder: true,
        supplierBills: { select: { id: true, status: true } },
        shop: { select: { id: true, companyId: true, taxId: true, gstRegistration: { select: { stateCode: true } } } },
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

    let supplier: { id: string; supplierName: string; taxId: string | null; state: string | null; country: string | null; vatNumber: string | null; tdsSectionId: string | null };
    if (dto.supplierId) {
      const found = await tx.supplier.findUnique({
        where: { id: dto.supplierId },
        select: { id: true, companyId: true, supplierName: true, taxId: true, state: true, country: true, vatNumber: true, tdsSectionId: true },
      });
      if (!found) throw new NotFoundException('Supplier not found');
      assertSupplierInTenant(user, found.companyId);
      supplier = found;
    } else {
      const supplierName = gr.supplierName.trim();
      const found = await tx.supplier.findFirst({
        where: {
          companyId,
          deletedAt: null,
          supplierName: { equals: supplierName, mode: 'insensitive' },
        },
        select: { id: true, supplierName: true, taxId: true, state: true, country: true, vatNumber: true, tdsSectionId: true },
      });
      if (!found) {
        throw new BadRequestException(
          `Supplier "${supplierName}" not found. Provide supplierId in the request body.`,
        );
      }
      supplier = found;
    }

    if (dto.lines && dto.lineCosts) throw new BadRequestException('Give lines or lineCosts, not both');
    await assertEntryDecimals(tx, companyId, (dto.lines ?? dto.lineCosts ?? []).map((l) => ({ rate: l.unitCost })));
    const reverseCharge = Boolean(dto.reverseCharge);
    const billDate = dto.billDate ? new Date(dto.billDate) : gr.grDate;
    // In a foreign currency (an import) the lines are in it, at its rate to the base currency.
    const fx = await this.billCurrency(tx, { shopId: gr.shopId, companyId, dto, billDate });
    // An import (slice 9.4): from a supplier outside India. Its GST is IGST, and its goods carry none (paid at customs).
    const isImport = billIsImport(dto.isImport, Boolean(fx.rate), supplier);
    // Each receipt line at the supplier's price where it differs (the difference is the bill's variance), with the
    // GST they charged: given on the line, else the product's HSN code rate or its own, when the supplier is registered.
    const built = await buildReceiptBillLines(tx, {
      companyId,
      shopTaxId: gr.shop.taxId,
      shopRegistrationState: gr.shop.gstRegistration?.stateCode,
      supplierTaxId: supplier.taxId,
      supplierState: supplier.state,
      reverseCharge,
      rate: fx.rate,
      imported: isImport,
      items: gr.items,
      lines: dto.lines ?? dto.lineCosts,
    });
    assertNonNegativeMoney(built.totals.totalValue, 'Supplier bill total');
    assertNoGstOnImportedGoods(built.rows, { isImport, reverseCharge });

    // Over-billing compares values before GST (in the base currency): the supplier's prices may exceed the receipt's
    // by the allowance.
    let overBilling: { allowancePercent: Prisma.Decimal; ceiling: Prisma.Decimal; message: string } | null = null;
    if (built.varianceAmount.gt(0)) {
      const settings = await tx.accountingSettings.findUnique({ where: { companyId }, select: { overBillingPercent: true } });
      const allowance = settings?.overBillingPercent ?? new Prisma.Decimal(0);
      const ceiling = roundMoney(built.receiptValue.mul(allowance.add(100)).div(100));
      if (built.beforeTaxInBase.gt(ceiling)) {
        const comesTo = fx.rate ? `${built.beforeTaxInBase.toFixed(2)} ${fx.base} (${built.totals.taxableValue.toFixed(2)} ${fx.currency})` : built.totals.taxableValue.toFixed(2);
        overBilling = {
          allowancePercent: allowance,
          ceiling,
          message: `The bill comes to ${comesTo} before GST, more than the receipt's ${built.receiptValue.toFixed(2)}${allowance.gt(0) ? ` plus the ${allowance.toFixed(2)}% allowed` : ''}`,
        };
      }
    }

    // The purchase tax template the rules pick for it (as its GST was charged): its accounts take the input tax.
    // Reverse-charge tax posts to the Input and Output RCM accounts instead, so no template applies.
    const tax = reverseCharge
      ? { templateId: null, accounts: {} }
      : await documentTaxTemplate(tx, gr.shopId, { kind: 'PURCHASE', partyGstin: supplier.taxId, supply: built.supplyType });
    // TDS under the section given (else the supplier's), on the bill's value before GST; none on an import, in rupees or not.
    assertNoTdsOnImport(dto, isImport);
    const tds = await billTds(tx, { companyId, supplier, sectionId: dto.tdsSectionId, skip: dto.skipTds || Boolean(fx.rate) || isImport, billDate, base: built.totals.taxableValue });
    // Its accounting dimensions (10.1b): the company's values, in use; they go on its price variance.
    const [dimensions] = await documentDimensions(tx, companyId, [{ at: 'Dimensions', raw: dto.dimensions }]);
    return { gr, companyId, supplier, reverseCharge, isImport, ...built, overBilling, tax, tds, billDate, fx, dimensions };
  }

  /** A bill from a goods receipt as it would be created, without saving it: the bill form shows its lines and totals. */
  async previewFromGoodsReceipt(user: RequestUser, goodsReceiptId: string, dto: CreateBillFromGoodsReceiptDto = {}) {
    return this.prisma.$transaction(async (tx) => {
      const draft = await this.receiptBill(tx, user, goodsReceiptId, dto);
      const productOf = new Map(draft.gr.items.map((item) => [item.id, item.product]));
      const taxTotal = roundMoney(draft.totals.totalCgst.add(draft.totals.totalSgst).add(draft.totals.totalIgst).add(draft.totals.totalCess));
      const blocked = blockedInputTax(draft.rows);
      return {
        goodsReceiptId: draft.gr.id,
        grNumber: draft.gr.grNumber,
        supplier: { id: draft.supplier.id, supplierName: draft.supplier.supplierName, taxId: draft.supplier.taxId, registered: draft.supplierRegistered },
        supplyType: draft.supplyType,
        reverseCharge: draft.reverseCharge,
        /** An import (slice 9.4): from a supplier outside India. */
        isImport: draft.isImport,
        /** A foreign-currency bill: its currency and rate; the lines and totals are in it. */
        currency: draft.fx.currency,
        exchangeRate: draft.fx.rate,
        baseCurrency: draft.fx.base,
        /** The receipt's value, the bill's value before GST and the variance, in the base currency. */
        receiptValue: draft.receiptValue,
        taxableInBase: draft.beforeTaxInBase,
        varianceAmount: draft.varianceAmount,
        overBilling: draft.overBilling,
        lines: draft.rows.map((row) => ({
          ...row,
          productCode: productOf.get(row.grItemId)?.productCode ?? null,
          description: productOf.get(row.grItemId)?.description ?? null,
        })),
        totals: draft.totals,
        taxTotal,
        /** Input tax the lines cannot claim (blocked credit): a cost. */
        blockedTax: roundMoney(blocked.CGST.add(blocked.SGST).add(blocked.IGST).add(blocked.CESS)),
        /** Under reverse charge: the GST you pay the government (not the supplier). */
        reverseChargeTax: draft.reverseCharge ? taxTotal : new Prisma.Decimal(0),
        /** TDS the bill deducts, and what the supplier is then owed. */
        tds: draft.tds ? { sectionCode: draft.tds.sectionCode, base: draft.tds.base, advanceBase: draft.tds.advanceBase, rate: draft.tds.rate, amount: draft.tds.amount, note: draft.tds.note } : null,
        payable: roundMoney(draft.totals.totalValue.sub(draft.tds?.amount ?? 0)),
      };
    });
  }

  async createFromGoodsReceipt(
    user: RequestUser,
    goodsReceiptId: string,
    dto: CreateBillFromGoodsReceiptDto = {},
  ) {
    const key = dto.idempotencyKey?.trim() || undefined;
    const scope = `supplier-bill:from-gr:company:${requireCompanyId(user)}`;
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint({ goodsReceiptId, ...payload });
    let replayed = false;
    const bill = await this.prisma.$transaction(async (tx) => {
      // A retry with the same key (the first answer lost on the way) returns the bill it made, not "already billed".
      await lockIdempotencyKey(tx, key, scope);
      const prior = await this.priorBill(tx, user, key, scope, fingerprint);
      if (prior) {
        replayed = true;
        return prior;
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'gr-bill:' + goodsReceiptId}::text))`;

      const draft = await this.receiptBill(tx, user, goodsReceiptId, dto);
      const { gr, supplier, rows, totals, varianceAmount, reverseCharge, isImport, tax, tds, billDate, fx, dimensions } = draft;
      if (draft.overBilling) throw new BadRequestException(draft.overBilling.message);
      const supplierId = supplier.id;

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
          ...totals,
          // In a foreign currency the totals are in it; the variance is in the base currency.
          currency: fx.currency,
          fxRateUsed: fx.rate,
          varianceAmount,
          reverseCharge,
          isImport,
          taxTemplateId: tax.templateId,
          ...tdsColumns(tds),
          ...invoice,
          paidValue: new Prisma.Decimal(0),
          remarks: dto.remarks ?? null,
          dimensions,
          createdById: user.id,
          items: {
            // Each line keeps the receipt line it bills, so a return of those goods takes its price and GST.
            create: rows.map(({ receiptRate: _receiptRate, rateSource: _rateSource, ...row }) => row),
          },
        },
        include: {
          supplier: true,
          purchaseOrder: true,
          goodsReceipt: true,
          items: { include: { product: true }, orderBy: { lineNo: 'asc' } },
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
        total: roundMoney(bill.totalValue.sub(bill.tdsAmount)),
        templateId: dto.paymentTermsTemplateId,
      });
      if (scheduledDue && !dto.dueDate) {
        await tx.supplierBillHeader.update({ where: { id: bill.id }, data: { dueDate: scheduledDue } });
        bill.dueDate = scheduledDue;
      }

      // Books active: the bill clears what its goods receipt put into Stock Received But Not Billed (at the
      // receipt's value), any difference in the supplier's prices goes to Purchase Price Variance, its input
      // tax to the input accounts (blocked credit to the variance; reverse charge to Input/Output RCM), and
      // the debt to the supplier is the bill total. A foreign-currency bill posts in the base currency at its rate.
      const posted = await this.vouchers.post(tx, {
        shopId: bill.shopId,
        sourceType: 'SUPPLIER_BILL',
        sourceId: bill.id,
        sourceEvent: 'POST',
        postingDate: bill.billDate,
        reference: bill.billNumber,
        description: `Supplier bill ${bill.billNumber} from ${bill.supplier.supplierName}`,
        createdById: user.id,
        lines: fx.rate ? foreignBillVoucherLines(bill, fx.rate, tax.accounts, tds?.accountId) : billVoucherLines(bill, tax.accounts, tds?.accountId),
      });
      // A price difference (or blocked tax) charged to an expense account is checked against its budgets (6.5).
      if (posted && !posted.replayed) await this.budgets.checkPosted(tx, posted.voucherId);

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
            taxableValue: bill.taxableValue.toString(),
            reverseCharge: bill.reverseCharge,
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

      await setIdempotentResult(tx, key, { billId: bill.id, fingerprint }, user.id, scope);
      return bill;
    }).catch((error: unknown) => this.duplicateInvoice(error, dto));

    // A replay already emailed the supplier the first time.
    if (!replayed) await this.autoSendSupplierBillEmail(user, bill).catch(() => undefined);
    return bill;
  }

  /**
   * A bill without a goods receipt (services, expenses, assets): lines charged
   * to accounts, with input GST split by the supplier's and shop's states.
   * Books active: Dr each line's account and Input CGST/SGST/IGST / Cr Creditors.
   * Blocked credit is charged to the line's account; under reverse charge the
   * tax goes to Input RCM / Output RCM and the supplier is owed the value before GST.
   */
  /**
   * A bill without a goods receipt as it would be created, without saving it: its lines with GST, totals, TDS and
   * what the supplier is owed, worked out by the same code as create.
   */
  async preview(user: RequestUser, dto: CreateStandaloneSupplierBillDto) {
    return this.prisma.$transaction(async (tx) => {
      const draft = await this.standaloneDraft(tx, user, dto);
      const { totals, tds } = draft;
      const taxTotal = roundMoney(totals.totalCgst.add(totals.totalSgst).add(totals.totalIgst).add(totals.totalCess));
      const blocked = blockedInputTax(draft.rows);
      return {
        shopId: draft.shopId,
        supplier: { id: draft.supplier.id, supplierName: draft.supplier.supplierName, taxId: draft.supplier.taxId },
        supplyType: draft.supplyType,
        reverseCharge: draft.reverseCharge,
        isImport: draft.isImport,
        currency: draft.fx.currency,
        exchangeRate: draft.fx.rate,
        baseCurrency: draft.fx.base,
        pricesIncludeTax: draft.pricesIncludeTax,
        lines: draft.rows,
        totals,
        taxTotal,
        /** Input tax the lines cannot claim (blocked credit): a cost. */
        blockedTax: roundMoney(blocked.CGST.add(blocked.SGST).add(blocked.IGST).add(blocked.CESS)),
        /** Under reverse charge: the GST you pay the government (not the supplier). */
        reverseChargeTax: draft.reverseCharge ? taxTotal : new Prisma.Decimal(0),
        /** TDS the bill deducts, and what the supplier is then owed. */
        tds: tds ? { sectionCode: tds.sectionCode, base: tds.base, advanceBase: tds.advanceBase, rate: tds.rate, amount: tds.amount, note: tds.note } : null,
        payable: roundMoney(totals.totalValue.sub(tds?.amount ?? 0)),
      };
    });
  }

  /** The checks, lines, GST, tax template and TDS of a would-be bill without a goods receipt, shared by preview and create. */
  private async standaloneDraft(tx: Prisma.TransactionClient, user: RequestUser, dto: CreateStandaloneSupplierBillDto) {
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('Choose the shop the bill is for');
    assertShopScope(user, shopId);
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
    if (!shop?.companyId) throw new BadRequestException('Shop not linked to a company');
    await assertEntryDecimals(tx, shop.companyId, dto.items.map((i) => ({ quantity: i.quantity, rate: i.unitCost })));
    const supplier = await tx.supplier.findUnique({ where: { id: dto.supplierId }, select: { id: true, companyId: true, deletedAt: true, supplierName: true, taxId: true, country: true, vatNumber: true, tdsSectionId: true } });
    if (!supplier || supplier.deletedAt) throw new NotFoundException('Supplier not found');
    assertSupplierInTenant(user, supplier.companyId);
    if (supplier.companyId !== shop.companyId) throw new BadRequestException('The supplier belongs to another company');

    const books = await tx.accountingSettings.findUnique({ where: { companyId: shop.companyId }, select: { status: true } });
    const reverseCharge = Boolean(dto.reverseCharge);
    // Undated: today in the shop's own calendar, numbered by the moment itself.
    const now = new Date();
    const billDate = dto.billDate ? new Date(dto.billDate) : await shopToday(tx, shopId, now);
    // In a foreign currency the lines are in it, at its rate to the base currency.
    const fx = await this.billCurrency(tx, { shopId, companyId: shop.companyId, dto, billDate });
    // An import (slice 9.4): from a supplier outside India. Its GST is IGST, and its goods carry none (paid at customs).
    const isImport = billIsImport(dto.isImport, Boolean(fx.rate), supplier);
    // Its accounting dimensions (10.1b): the bill's, and each line's over them; the company's values, in use.
    const [dimensions, ...lineDimensions] = await documentDimensions(tx, shop.companyId, [
      { at: 'Dimensions', raw: dto.dimensions },
      ...dto.items.map((item, index) => ({ at: `Line ${index + 1}`, raw: item.dimensions })),
    ]);
    const { rows, totals, supplyType, pricesIncludeTax } = await buildBillLines(tx, {
      shopId,
      supplierId: dto.supplierId,
      items: dto.items.map((item, index) => ({ ...item, dimensions: lineDimensions[index] })),
      requireAccounts: books?.status === 'ACTIVE',
      reverseCharge,
      imported: isImport,
      // MRP pricing: the company's basis (kept on the bill).
      pricesIncludeTax: await companyPricesIncludeTax(tx, shop.companyId),
    });
    assertNoGstOnImportedGoods(rows, { isImport, reverseCharge });
    // Lines for a service over a period (6.4b): their cost waits in Deferred Expense and is recognized month by
    // month into the line's account. Only on a bill in the base currency, with the books active.
    const deferredRows = rows.filter((r) => r.serviceStartDate && r.serviceEndDate);
    if (deferredRows.length) {
      if (fx.rate) throw new BadRequestException('An expense over a service period is deferred on bills in the base currency for now');
      if (books?.status !== 'ACTIVE') throw new BadRequestException('A service period defers the expense in the books: activate them first');
    }
    // The purchase tax template the rules pick for it (as its GST was charged): its accounts take the input tax.
    // Reverse-charge tax posts to the Input and Output RCM accounts instead, so no template applies.
    const tax = reverseCharge
      ? { templateId: null, accounts: {} }
      : await documentTaxTemplate(tx, shopId, { kind: 'PURCHASE', partyGstin: supplier.taxId, supply: supplyType });
    assertNonNegativeMoney(totals.totalValue, 'Supplier bill total');
    const invoice = this.supplierInvoice(dto.supplierId, dto);
    await this.assertInvoiceNumberFree(tx, invoice.supplierInvoiceKey, invoice.supplierInvoiceNumber);

    // TDS under the section given (else the supplier's), on the bill's value before GST; none on an import, in rupees or not.
    assertNoTdsOnImport(dto, isImport);
    const tds = await billTds(tx, { companyId: shop.companyId, supplier, sectionId: dto.tdsSectionId, skip: dto.skipTds || Boolean(fx.rate) || isImport, billDate, base: totals.taxableValue });
    return { shopId, shop: { companyId: shop.companyId }, supplier, now, billDate, fx, isImport, reverseCharge, rows, totals, supplyType, pricesIncludeTax, deferredRows, tax, invoice, tds, dimensions };
  }

  async create(user: RequestUser, dto: CreateStandaloneSupplierBillDto) {
    const key = dto.idempotencyKey?.trim() || undefined;
    const scope = `supplier-bill:create:company:${requireCompanyId(user)}`;
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint(payload);
    let replayed = false;
    const bill = await this.prisma.$transaction(async (tx) => {
      // A retry with the same key (the first answer lost on the way) returns the bill it made.
      await lockIdempotencyKey(tx, key, scope);
      const prior = await this.priorBill(tx, user, key, scope, fingerprint);
      if (prior) {
        replayed = true;
        return prior;
      }
      const { shopId, shop, now, billDate, fx, isImport, reverseCharge, rows, totals, pricesIncludeTax, deferredRows, tax, invoice, tds, dimensions } = await this.standaloneDraft(tx, user, dto);
      const billNumber =
        dto.billNumber?.trim() || (await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'SBILL', date: dto.billDate ? billDate : now }));
      const created = await tx.supplierBillHeader.create({
        data: {
          pricesIncludeTax,
          billNumber,
          billDate,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          shopId,
          supplierId: dto.supplierId,
          status: SupplierBillStatus.ISSUED,
          ...totals,
          currency: fx.currency,
          fxRateUsed: fx.rate,
          ...invoice,
          paidValue: new Prisma.Decimal(0),
          remarks: dto.remarks ?? null,
          dimensions,
          taxTemplateId: tax.templateId,
          reverseCharge,
          isImport,
          ...tdsColumns(tds),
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
        total: roundMoney(totals.totalValue.sub(tds?.amount ?? 0)),
        templateId: dto.paymentTermsTemplateId,
      });
      if (scheduledDue && !dto.dueDate) {
        await tx.supplierBillHeader.update({ where: { id: created.id }, data: { dueDate: scheduledDue } });
        created.dueDate = scheduledDue;
      }

      const posted = await this.vouchers.post(tx, {
        shopId,
        sourceType: 'SUPPLIER_BILL',
        sourceId: created.id,
        sourceEvent: 'POST',
        postingDate: billDate,
        reference: created.billNumber,
        description: `Supplier bill ${created.billNumber} from ${created.supplier.supplierName}`,
        createdById: user.id,
        lines: () => Promise.resolve(fx.rate ? foreignBillVoucherLines(created, fx.rate, tax.accounts, tds?.accountId) : billVoucherLines(created, tax.accounts, tds?.accountId)),
      });
      // Its lines charged to expense accounts are checked against their budgets (6.5): over one set to stop, the bill
      // is refused; set to warn, it is saved with a warning. A deferred line's expense counts in the months it is
      // recognized, not here.
      if (posted && !posted.replayed) await this.budgets.checkPosted(tx, posted.voucherId);
      if (deferredRows.length) {
        // Each service line's schedule: recognized into its own account month by month over its service period.
        await this.deferred.createForDocument(tx, {
          companyId: shop.companyId,
          kind: DeferredKind.EXPENSE,
          documentType: PaymentAllocationDocType.SUPPLIER_BILL,
          documentId: created.id,
          documentNumber: created.billNumber,
          shopId,
          deferredKey: 'deferred_expense',
          createdById: user.id,
          lines: created.items
            .filter((i) => i.serviceStartDate && i.serviceEndDate)
            .map((i) => ({
              itemId: i.id,
              description: i.description ?? 'Service',
              amount: billLineCost(i),
              start: i.serviceStartDate!,
              end: i.serviceEndDate!,
              recognizeAccountId: i.accountId!,
              dimensions: tagged(created.dimensions, i.dimensions).dimensions,
            })),
        });
      }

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
      await setIdempotentResult(tx, key, { billId: created.id, fingerprint }, user.id, scope);
      return created;
    }).catch((error: unknown) => this.duplicateInvoice(error, dto));

    // A replay already emailed the supplier the first time.
    if (!replayed) await this.autoSendSupplierBillEmail(user, bill).catch(() => undefined);
    return bill;
  }

  async sendToSupplier(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const bill = await this.get(user, id);
    assertSupplierBillAction(bill.status, SupplierBillAction.SEND);
    const recipient = documentRecipient(
      bill.supplier.email,
      options,
      `Supplier email is missing for "${bill.supplier.supplierName}". Add an email on the supplier record and try again.`,
    );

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
      ...sendExtras(options, { supplierId: bill.supplierId }),
      billId: id,
      companyId: shop.companyId,
      shopId: bill.shopId,
      recipient,
      content,
      prepared,
      documentNumber: bill.billNumber,
      trigger,
    });

    if (options?.draft) return result;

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
      // Its TDS paid with a challan (slice 9.5): the challan would pay TDS never deducted. The bill's row is locked
      // first, as matching it to a challan locks it: either this sees the match, or the match sees the bill void.
      await tx.$queryRaw`SELECT id FROM supplier_bill_header WHERE id = ${id}::uuid FOR UPDATE`;
      await assertTdsNotOnChallan(tx, { supplierBillId: id }, `bill ${bill.billNumber}`);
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
          // What was written on the bill stays; why it was voided goes under it.
          ...(reason ? { remarks: [bill.remarks?.trim(), `Voided: ${reason}`].filter(Boolean).join('\n') } : {}),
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
        lines: async () => {
          const section = updated.tdsSectionId ? await tx.tdsSection.findUnique({ where: { id: updated.tdsSectionId }, select: { accountId: true } }) : null;
          const accounts = await templateAccounts(tx, updated.taxTemplateId);
          return updated.fxRateUsed ? foreignBillVoucherLines(updated, updated.fxRateUsed, accounts, section?.accountId) : billVoucherLines(updated, accounts, section?.accountId);
        },
      });
      // Its deferred expense (6.4b): what was recognized is reversed today, the months still to come cancelled.
      await this.deferred.cancelForDocument(tx, PaymentAllocationDocType.SUPPLIER_BILL, updated.id, undefined, user.id);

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
