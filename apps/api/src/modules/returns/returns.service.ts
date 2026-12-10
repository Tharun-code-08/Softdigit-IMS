import { ModuleAccessService } from '../../common/config/module-access.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { SerialNumberStatus } from '@prisma/client';
import { SerialNumbersService, cleanSerials } from '../serials/serial-numbers.service';
import { ConfigService } from '@nestjs/config';
import {
  AuditAction,
  CostingMethod,
  CreditNoteStatus,
  DocumentEmailTrigger,
  DocumentStatus,
  EinvoiceDocumentType,
  InvoiceStatus,
  Prisma,
  ReturnCondition,
  ReturnStatus,
  SalesOrderStatus,
  SupplierBillStatus,
  SupplierReturnReasonCode,
  TransactionType,
} from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { buildSupplierReturnAckUrl } from '../../common/mail/portal-url';
import type { RequestUser } from '../../common/types/request-user';
import { ReturnImageStorageService } from '../../common/upload/return-image-storage.service';
import { assertNotFuture } from '../../common/utils/date-guards';
import { asMoney, roundMoney } from '../../common/utils/money';
import { computeSalesOrderLineTotals } from '../../common/utils/sales-order-gst';
import { invoiceOpenBalance, supplierBillOpenBalance } from '../../common/utils/invoice-balance';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { assertShopScope, requireCompanyId, shopListWhere } from '../../common/utils/shop-scope';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { shopToday } from '../../common/utils/tenant-today';
import { assertBaseCurrencyInvoice } from '../accounting/posting/document-fx';
import { assertNoLiveDeferral } from '../accounting/deferred/deferred.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import { EinvoiceRequestService } from '../accounting/posting/einvoice-request.service';
import { storedDimensions } from '../accounting/dimensions/dimension-rules';
import { creditNoteLines } from '../accounting/posting/sales-lines';
import { templateAccounts } from '../../common/tax/document-tax';
import { supplierReturnAmounts, supplierReturnVoucherLines } from '../supplier-bills/supplier-return-lines';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockService } from '../stock/stock.service';
import { ApplyCreditNoteDto } from './dto/apply-credit-note.dto';
import { CreateCustomerReturnDto } from './dto/create-customer-return.dto';
import {
  CreateSupplierReturnDto,
  CreateSupplierReturnItemDto,
} from './dto/create-supplier-return.dto';
import { UpdateSupplierReturnDto } from './dto/update-supplier-return.dto';
import { UploadSupplierReturnImageDto } from './dto/upload-supplier-return-image.dto';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { returnNoticeDefaults } from '../email-notifications/email-notifications.outbound';
import { sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import { OutboxService } from '../../common/event-platform/outbox.service';
import { emitInvoicePaid, type SettledInvoice } from '../invoices/invoice-paid.event';

const supplierReturnInclude = Prisma.validator<Prisma.SupplierReturnInclude>()({
  shop: {
    select: {
      id: true,
      shopName: true,
      shopNumber: true,
      email: true,
      companyId: true,
      company: { select: { companyName: true } },
    },
  },
  supplier: {
    select: {
      id: true,
      supplierName: true,
      email: true,
      city: true,
      state: true,
      country: true,
    },
  },
  purchaseOrder: {
    select: {
      id: true,
      poNumber: true,
      supplier: true,
    },
  },
  goodsReceipt: {
    select: {
      id: true,
      grNumber: true,
      grDate: true,
      supplierName: true,
      purchaseOrderId: true,
    },
  },
  images: true,
  items: {
    include: {
      product: {
        select: {
          id: true,
          productCode: true,
          description: true,
        },
      },
      goodsReceiptItem: {
        include: {
          product: {
            select: {
              id: true,
              productCode: true,
              description: true,
            },
          },
        },
      },
      images: true,
    },
  },
});

type SupplierReturnRecord = Prisma.SupplierReturnGetPayload<{
  include: typeof supplierReturnInclude;
}>;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function reasonLabel(reason?: SupplierReturnReasonCode | null): string {
  switch (reason) {
    case SupplierReturnReasonCode.DAMAGED:
      return 'Damaged';
    case SupplierReturnReasonCode.WRONG_ITEM:
      return 'Wrong item';
    case SupplierReturnReasonCode.EXPIRED:
      return 'Expired';
    case SupplierReturnReasonCode.EXCESS:
      return 'Excess';
    default:
      return 'Other';
  }
}

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly valuation: StockValuationService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly returnImages: ReturnImageStorageService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentEmail: DocumentEmailService,
    private readonly modules: ModuleAccessService,
    private readonly outbox: OutboxService,
    private readonly stockVouchers: DocumentVoucherService,
    private readonly einvoices: EinvoiceRequestService,
    /** B3.7c: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
  ) {}

  /** B3.7c: whether serialised products move by serial for this shop's company (serials module). */
  private async serialsCompany(tx: Prisma.TransactionClient, shopId: string): Promise<string | null> {
    if (!this.serials) return null;
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
    return shop?.companyId && (await this.serials.enabled(shop.companyId, shopId)) ? shop.companyId : null;
  }

  // -- Customer returns -----------------------------------------------------

  /**
   * A customer return must belong to the shop and customer, and when it names
   * an invoice or sales order, each line must be a product that was sold on it,
   * within the quantity not yet returned and at no more than the net price it
   * was sold at (after the line discount). Returns the sales order the return is
   * checked against, with each product's GST rates and the sale's supply type,
   * so the return reverses GST exactly as it was charged.
   */
  private async assertCustomerReturnAgainstSale(shopId: string, dto: CreateCustomerReturnDto) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: dto.customerId },
      select: { shopId: true },
    });
    if (!customer || customer.shopId !== shopId) {
      throw new BadRequestException('Customer must belong to the selected shop');
    }

    let salesOrderId = dto.salesOrderId ?? null;
    if (dto.invoiceId) {
      const invoice = await this.prisma.invoiceHeader.findUnique({
        where: { id: dto.invoiceId },
        select: { shopId: true, customerId: true, salesOrderId: true, status: true },
      });
      if (!invoice || invoice.shopId !== shopId || invoice.customerId !== dto.customerId) {
        throw new BadRequestException('Invoice must belong to this shop and customer');
      }
      if (invoice.status === InvoiceStatus.VOID) {
        throw new BadRequestException('Cannot return against a voided invoice');
      }
      if (salesOrderId && invoice.salesOrderId && salesOrderId !== invoice.salesOrderId) {
        throw new BadRequestException('Invoice and sales order do not match');
      }
      salesOrderId = salesOrderId ?? invoice.salesOrderId;
    }
    if (!salesOrderId) return { salesOrderId: null, gst: null };

    const so = await this.prisma.salesOrderHeader.findUnique({
      where: { id: salesOrderId },
      select: {
        shopId: true,
        customerId: true,
        status: true,
        gstSupplyType: true,
        pricesIncludeTax: true,
        items: {
          select: { productId: true, quantity: true, unitPrice: true, discountAmount: true, cgstRate: true, sgstRate: true, igstRate: true, cessRate: true, cessPerUnit: true },
        },
      },
    });
    if (!so || so.shopId !== shopId || so.customerId !== dto.customerId) {
      throw new BadRequestException('Sales order must belong to this shop and customer');
    }
    if (so.status === SalesOrderStatus.DRAFT || so.status === SalesOrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot return against a draft or cancelled sales order');
    }

    type SoldLine = { qty: Prisma.Decimal; maxPrice: Prisma.Decimal; cgstRate: number; sgstRate: number; igstRate: number; cessRate: number; cessPerUnit: number };
    const sold = new Map<string, SoldLine>();
    for (const line of so.items) {
      const prev = sold.get(line.productId);
      // Net pre-tax price per unit after the line discount: what the customer paid before GST.
      const net = new Prisma.Decimal(line.quantity).gt(0)
        ? new Prisma.Decimal(line.quantity).mul(line.unitPrice).sub(line.discountAmount ?? 0).div(line.quantity)
        : new Prisma.Decimal(line.unitPrice);
      sold.set(line.productId, {
        qty: (prev?.qty ?? new Prisma.Decimal(0)).add(line.quantity),
        maxPrice: Prisma.Decimal.max(prev?.maxPrice ?? new Prisma.Decimal(0), roundMoney(net)),
        // A product sold on several lines keeps the first line's rates; GST rates are per product.
        cgstRate: prev?.cgstRate ?? Number(line.cgstRate ?? 0),
        sgstRate: prev?.sgstRate ?? Number(line.sgstRate ?? 0),
        igstRate: prev?.igstRate ?? Number(line.igstRate ?? 0),
        cessRate: prev?.cessRate ?? Number(line.cessRate ?? 0),
        cessPerUnit: prev?.cessPerUnit ?? Number(line.cessPerUnit ?? 0),
      });
    }
    const priorReturns = await this.prisma.customerReturnItem.groupBy({
      by: ['productId'],
      where: {
        header: { salesOrderId, status: { not: ReturnStatus.CANCELLED } },
      },
      _sum: { quantity: true },
    });
    const returned = new Map(priorReturns.map((r) => [r.productId, r._sum.quantity ?? new Prisma.Decimal(0)]));

    const requested = new Map<string, Prisma.Decimal>();
    for (const it of dto.items) {
      const line = sold.get(it.productId);
      if (!line) {
        throw new BadRequestException(`Product ${it.productId} was not sold on this order`);
      }
      if (asMoney(it.unitPrice).gt(line.maxPrice)) {
        throw new BadRequestException(
          `Return price cannot exceed the net price the product was sold at (${line.maxPrice.toString()} ${so.pricesIncludeTax ? 'including' : 'before'} GST)`,
        );
      }
      requested.set(it.productId, (requested.get(it.productId) ?? new Prisma.Decimal(0)).add(asMoney(it.quantity)));
    }
    for (const [productId, qty] of requested) {
      const line = sold.get(productId)!;
      const remaining = line.qty.sub(returned.get(productId) ?? 0);
      if (qty.gt(remaining)) {
        throw new BadRequestException(
          `Return quantity exceeds what can still be returned (${remaining.toString()} left)`,
        );
      }
    }
    return { salesOrderId, gst: { supplyType: so.gstSupplyType, pricesIncludeTax: so.pricesIncludeTax, lines: sold } };
  }

  async createCustomerReturn(user: RequestUser, dto: CreateCustomerReturnDto) {
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    assertShopScope(user, shopId);

    // Undated: today in the shop's own calendar, numbered by the moment itself.
    const now = new Date();
    const returnDate = dto.returnDate ? new Date(dto.returnDate) : await shopToday(this.prisma, shopId, now);
    assertNotFuture(returnDate);
    const { salesOrderId, gst } = await this.assertCustomerReturnAgainstSale(shopId, dto);
    let total = new Prisma.Decimal(0);
    const items = dto.items.map((it) => {
      // Against a sale, GST and cess are reversed at the rates they were charged; a
      // return with no sale carries none (a GST credit note needs the original invoice).
      const rates = gst?.lines.get(it.productId);
      const t = computeSalesOrderLineTotals(
        {
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice),
          cgstRate: rates?.cgstRate ?? 0,
          sgstRate: rates?.sgstRate ?? 0,
          igstRate: rates?.igstRate ?? 0,
          cessRate: rates?.cessRate ?? 0,
          cessPerUnit: rates?.cessPerUnit ?? 0,
          // Returned on the sale's own pricing basis (at an MRP, the price includes the GST).
          pricesIncludeTax: gst?.pricesIncludeTax ?? false,
        },
        gst?.supplyType,
      );
      total = total.add(t.lineValue);
      return {
        productId: it.productId,
        quantity: t.quantity,
        uom: it.uom ?? 'UNIT',
        unitPrice: t.unitPrice,
        cgstRate: t.cgstRate,
        sgstRate: t.sgstRate,
        igstRate: t.igstRate,
        taxableValue: t.taxable,
        cgstAmount: t.cgstAmount,
        sgstAmount: t.sgstAmount,
        igstAmount: t.igstAmount,
        cessAmount: t.cessAmount,
        lineValue: t.lineValue,
        condition: it.condition ?? ReturnCondition.SELLABLE,
        serialNumbers: cleanSerials(it.serialNumbers),
      };
    });

    return this.prisma.$transaction(async (tx) => {
      const number = await this.numbers.nextConfiguredNumber(tx, {
        shopId,
        docType: 'CRT',
        date: dto.returnDate ? returnDate : now,
      });
      const created = await tx.customerReturn.create({
        data: {
          returnNumber: number,
          returnDate,
          shopId,
          customerId: dto.customerId,
          invoiceId: dto.invoiceId ?? null,
          salesOrderId,
          reason: dto.reason ?? null,
          remarks: dto.remarks ?? null,
          status: ReturnStatus.DRAFT,
          totalValue: roundMoney(total),
          createdById: user.id,
          items: { create: items },
        },
        include: { items: true },
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'CUSTOMER_RETURN',
          entityId: created.id,
          newValues: {
            returnNumber: created.returnNumber,
            customerId: created.customerId,
            totalValue: created.totalValue.toString(),
          },
        },
        tx,
      );
      return created;
    });
  }

  /** Current average cost at the shop, falling back to the product's purchase price. */
  private async returnUnitCost(tx: Prisma.TransactionClient, shopId: string, productId: string) {
    const summary = await tx.stockSummary.findUnique({
      where: { shopId_productId: { shopId, productId } },
      select: { avgCost: true },
    });
    if (summary && summary.avgCost.gt(0)) return summary.avgCost;
    const product = await tx.product.findUnique({ where: { id: productId }, select: { purchasePrice: true } });
    return product?.purchasePrice ?? new Prisma.Decimal(0);
  }

  async postCustomerReturn(user: RequestUser, id: string) {
    const ret = await this.prisma.customerReturn.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!ret) throw new NotFoundException('Customer return not found');
    assertShopScope(user, ret.shopId);
    if (ret.status === ReturnStatus.POSTED) return ret;
    if (ret.status !== ReturnStatus.DRAFT) {
      throw new BadRequestException(`Cannot post return in status ${ret.status}`);
    }

    const shop = await this.prisma.shop.findUnique({
      where: { id: ret.shopId },
      select: { costingMethod: true },
    });
    const method = shop?.costingMethod ?? CostingMethod.AVERAGE;

    return this.prisma.$transaction(async (tx) => {
      const transitioned = await tx.customerReturn.updateMany({
        where: { id, status: ReturnStatus.DRAFT },
        data: {
          status: ReturnStatus.POSTED,
          postedAt: new Date(),
          updatedById: user.id,
        },
      });
      if (transitioned.count === 0) {
        throw new ConflictException('Customer return state changed concurrently');
      }

      let returnedValue = new Prisma.Decimal(0);
      let writtenOffValue = new Prisma.Decimal(0);
      // B3.7c: a serialised product's units come back by serial: sellable ones into stock, damaged ones scrapped.
      const serialsCompany = await this.serialsCompany(tx, ret.shopId);
      for (const line of ret.items) {
        if (serialsCompany) {
          const damaged = line.condition === ReturnCondition.DAMAGED;
          await this.serials!.move(tx, {
            companyId: serialsCompany,
            productId: line.productId,
            quantity: line.quantity,
            serials: line.serialNumbers,
            from: [SerialNumberStatus.SOLD],
            customerId: ret.customerId,
            to: damaged ? { status: SerialNumberStatus.SCRAPPED, shopId: ret.shopId } : { status: SerialNumberStatus.IN_STOCK, shopId: ret.shopId, storageLocationId: null, clearSale: true },
            event: damaged ? 'SCRAPPED' : 'RETURNED_BY_CUSTOMER',
            document: { type: 'CUSTOMER_RETURN', id: ret.id, number: ret.returnNumber },
            userId: user.id,
            label: 'A returned line',
          });
        }
        // Returned goods come back at what they cost, not at the selling price.
        const unitCost = await this.returnUnitCost(tx, ret.shopId, line.productId);
        const back = await this.valuation.postInflow(tx, {
          type: TransactionType.GOODS_RECEIPT,
          ref: ret.returnNumber,
          date: ret.returnDate,
          shopId: ret.shopId,
          productId: line.productId,
          qty: new Prisma.Decimal(line.quantity),
          unitCost,
          method,
          remarks: 'Customer return',
          sourceType: 'CUSTOMER_RETURN',
          sourceId: ret.id,
          sourceLineId: line.id,
          idempotencyKey: `cust-ret:${ret.id}:${line.id}`,
          userId: user.id,
        });
        returnedValue = returnedValue.add(back.movement.value ?? 0);
        if (line.condition === ReturnCondition.DAMAGED) {
          const writtenOff = await this.writeOffDamagedReturnLine(tx, ret, line, method, user.id);
          writtenOffValue = writtenOffValue.add(writtenOff.value);
        }
      }
      // Books active: the stock comes back at cost against cost of goods sold (Dr Stock In Hand / Cr Cost of
      // Goods Sold); damaged lines then leave to Stock Damage. The credit note's sales side posts in a later phase.
      await this.stockVouchers.post(tx, {
        shopId: ret.shopId,
        sourceType: 'CUSTOMER_RETURN',
        sourceId: ret.id,
        sourceEvent: 'POST',
        postingDate: ret.returnDate,
        reference: ret.returnNumber,
        description: `Customer return ${ret.returnNumber}: stock back at cost`,
        createdById: user.id,
        lines: [
          { key: 'stock_in_hand', shopId: ret.shopId, amount: returnedValue },
          { key: 'cost_of_goods_sold', shopId: ret.shopId, amount: returnedValue.neg() },
          { key: 'stock_damage', shopId: ret.shopId, amount: writtenOffValue },
          { key: 'stock_in_hand', shopId: ret.shopId, amount: writtenOffValue.neg() },
        ],
      });

      const creditNumber = await this.numbers.nextConfiguredNumber(tx, {
        shopId: ret.shopId,
        docType: 'CN',
        date: ret.returnDate,
      });
      // The credit note reverses the tax on the sale's own tax accounts: its invoice's template (the return's
      // invoice, else its sales order's), else the default accounts the sale posted to.
      const sale = ret.invoiceId
        ? await tx.invoiceHeader.findUnique({ where: { id: ret.invoiceId }, select: { id: true, taxTemplateId: true, invoiceNumber: true, shopId: true, currency: true, fxRateUsed: true, dimensions: true } })
        : ret.salesOrderId
          ? await tx.invoiceHeader.findFirst({ where: { salesOrderId: ret.salesOrderId, status: { not: InvoiceStatus.VOID } }, select: { id: true, taxTemplateId: true, invoiceNumber: true, shopId: true, currency: true, fxRateUsed: true, dimensions: true } })
          : null;
      if (sale) await assertBaseCurrencyInvoice(tx, sale, 'A return');
      if (sale) await assertNoLiveDeferral(tx, sale, 'A return');
      const saleTemplateId = sale?.taxTemplateId ?? null;
      const creditNote = await tx.creditNote.create({
        data: {
          creditNumber,
          creditDate: ret.returnDate,
          shopId: ret.shopId,
          customerId: ret.customerId,
          invoiceId: ret.invoiceId,
          returnId: ret.id,
          status: CreditNoteStatus.ISSUED,
          amount: ret.totalValue,
          ...sumReturnGst(ret.items),
          taxTemplateId: saleTemplateId,
          // Its sale's accounting dimensions (10.1b), so the returns line sits with the sale's income.
          dimensions: storedDimensions(sale?.dimensions),
          createdById: user.id,
        },
      });
      // Books active: Dr Sales Returns and Dr Output GST (the tax reversed) / Cr Debtors (customer). Applying the
      // credit to an invoice below only allocates it within the customer's balance; it posts nothing.
      await this.stockVouchers.post(tx, {
        shopId: creditNote.shopId,
        sourceType: 'CREDIT_NOTE',
        sourceId: creditNote.id,
        sourceEvent: 'POST',
        postingDate: creditNote.creditDate,
        reference: creditNote.creditNumber,
        description: `Credit note ${creditNote.creditNumber} for return ${ret.returnNumber}`,
        createdById: user.id,
        lines: creditNoteLines(creditNote, await templateAccounts(tx, saleTemplateId)),
      });
      // B2B under a GSTIN with e-invoicing on: the credit note's IRN is asked for once this commits.
      await this.einvoices.requestInTx(tx, { documentType: EinvoiceDocumentType.CREDIT_NOTE, documentId: creditNote.id, userId: user.id });
      // A return against an invoice settles that invoice first (RET-05); any credit
      // left over stays on the credit note for another invoice or a refund.
      if (ret.invoiceId) {
        await applyCreditToInvoice(tx, { creditNoteId: creditNote.id, invoiceId: ret.invoiceId, userId: user.id }, (invoice) =>
          emitInvoicePaid(this.outbox, tx, invoice),
        );
      }

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'CUSTOMER_RETURN',
          entityId: ret.id,
          newValues: { status: ReturnStatus.POSTED, creditNumber },
        },
        tx,
      );

      return tx.customerReturn.findUniqueOrThrow({
        where: { id },
        include: { items: true, creditNote: true },
      });
    });
  }

  /**
   * Apply unapplied credit from a credit note to an open invoice of the same customer
   * and shop (RET-05, #209). Applies at most the invoice's open balance.
   */
  async applyCreditNote(user: RequestUser, creditNoteId: string, dto: ApplyCreditNoteDto) {
    const note = await this.prisma.creditNote.findUnique({ where: { id: creditNoteId } });
    if (!note) throw new NotFoundException('Credit note not found');
    assertShopScope(user, note.shopId);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const applied = await applyCreditToInvoice(
        tx,
        {
          creditNoteId,
          invoiceId: dto.invoiceId,
          userId: user.id,
          amount: dto.amount === undefined ? undefined : roundMoney(new Prisma.Decimal(dto.amount)),
        },
        (invoice) => emitInvoicePaid(this.outbox, tx, invoice),
      );
      if (applied.lte(0)) throw new BadRequestException('The invoice has no open balance to settle');
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'CREDIT_NOTE',
          entityId: creditNoteId,
          newValues: { appliedToInvoiceId: dto.invoiceId, amount: applied.toString() },
        },
        tx,
      );
      const [creditNote, invoice] = await Promise.all([
        tx.creditNote.findUniqueOrThrow({ where: { id: creditNoteId } }),
        tx.invoiceHeader.findUniqueOrThrow({
          where: { id: dto.invoiceId },
          select: { id: true, invoiceNumber: true, status: true, totalValue: true, paidValue: true, creditedValue: true },
        }),
      ]);
      return { applied: applied.toString(), creditNote, invoice: { ...invoice, balanceDue: invoiceOpenBalance(invoice).toString() } };
    });
  }

  /**
   * A damaged returned line is received (so the ledger shows the return) and then
   * written off straight to the damaged register, so it never becomes sellable
   * (RET-06). One damaged-stock record and one DAMAGE movement per line, both
   * keyed by the line so a retry cannot write them twice.
   */
  private async writeOffDamagedReturnLine(
    tx: Prisma.TransactionClient,
    ret: { id: string; shopId: string; returnNumber: string; returnDate: Date },
    line: { id: string; productId: string; quantity: Prisma.Decimal },
    method: CostingMethod,
    userId: string,
  ) {
    const damageNumber = await this.numbers.nextConfiguredNumber(tx, { shopId: ret.shopId, docType: 'DM', date: ret.returnDate });
    const damaged = await tx.damagedStock.create({
      data: {
        damageNumber,
        damageDate: ret.returnDate,
        shopId: ret.shopId,
        productId: line.productId,
        damagedQuantity: new Prisma.Decimal(line.quantity),
        reason: `Damaged on customer return ${ret.returnNumber}`,
        status: DocumentStatus.POSTED,
        postedAt: new Date(),
        createdById: userId,
      },
    });
    const out = await this.valuation.postOutflow(tx, {
      type: TransactionType.DAMAGE,
      ref: damageNumber,
      date: ret.returnDate,
      shopId: ret.shopId,
      productId: line.productId,
      qty: new Prisma.Decimal(line.quantity),
      method,
      remarks: `Damaged on customer return ${ret.returnNumber}`,
      sourceType: 'CUSTOMER_RETURN',
      sourceId: ret.id,
      sourceLineId: line.id,
      idempotencyKey: `cust-ret-dm:${ret.id}:${line.id}`,
      userId,
    });
    /** `value`: the cost written off, which the return's voucher posts to Stock Damage. */
    return { damaged, value: out.movement.value ?? new Prisma.Decimal(0) };
  }

  // -- Supplier returns -----------------------------------------------------

  private async findSupplierReturnRecord(id: string): Promise<SupplierReturnRecord> {
    const ret = await this.prisma.supplierReturn.findUnique({
      where: { id },
      include: supplierReturnInclude,
    });
    if (!ret) throw new NotFoundException('Supplier return not found');
    return ret;
  }

  private async getSupplierReturnRecord(user: RequestUser, id: string): Promise<SupplierReturnRecord> {
    const ret = await this.findSupplierReturnRecord(id);
    assertShopScope(user, ret.shopId);
    return ret;
  }

  /**
   * What a return's lines are worth to the supplier: priced as the receipt's bill priced them (the supplier's
   * price, the GST charged, whether its input tax was claimed, reverse charge), else at the receipt's prices with
   * GST at the items' rates. Also the bill's tax template, whose accounts give the input tax back.
   */
  private async priceSupplierReturn(
    tx: Prisma.TransactionClient,
    args: {
      shopId: string;
      supplierId: string | null;
      goodsReceiptId: string | null;
      items: { goodsReceiptItemId: string | null; productId: string; quantity: Prisma.Decimal.Value; unitCost: Prisma.Decimal.Value }[];
    },
  ) {
    const [shop, supplier, bill, products] = await Promise.all([
      tx.shop.findUnique({ where: { id: args.shopId }, select: { companyId: true, taxId: true, gstRegistration: { select: { stateCode: true } } } }),
      args.supplierId ? tx.supplier.findUnique({ where: { id: args.supplierId }, select: { taxId: true, state: true } }) : null,
      // With no supplier recorded the return posts to Stock Received But Not Billed, without GST: no bill applies.
      // A foreign-currency bill's prices are not in the base currency: such a return is priced from the receipt (6.1c).
      args.supplierId && args.goodsReceiptId
        ? tx.supplierBillHeader.findFirst({
            where: { goodsReceiptId: args.goodsReceiptId, status: { not: SupplierBillStatus.VOID }, fxRateUsed: null },
            orderBy: { createdAt: 'desc' },
            select: {
              taxTemplateId: true,
              reverseCharge: true,
              pricesIncludeTax: true,
              totalIgst: true,
              items: { select: { grItemId: true, productId: true, unitCost: true, gstRate: true, cessRate: true, cessPerUnit: true, itcEligible: true } },
            },
          })
        : null,
      tx.product.findMany({ where: { id: { in: [...new Set(args.items.map((i) => i.productId))] } }, select: { id: true, hsnCode: true, gstRate: true } }),
    ]);
    const productOf = new Map(products.map((p) => [p.id, p]));
    const priced = await supplierReturnAmounts(tx, {
      companyId: shop?.companyId ?? null,
      shop,
      supplier,
      bill,
      items: args.items.map((item) => ({
        goodsReceiptItemId: item.goodsReceiptItemId,
        productId: item.productId,
        quantity: new Prisma.Decimal(item.quantity),
        unitCost: new Prisma.Decimal(item.unitCost),
        product: productOf.get(item.productId) ?? null,
      })),
    });
    return { ...priced, taxTemplateId: bill?.taxTemplateId ?? null };
  }

  private async resolveSupplierDraftData(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    dto: {
      goodsReceiptId: string;
      shopId?: string;
      supplierRef?: string;
      remarks?: string;
      internalCcEmail?: string;
      items: CreateSupplierReturnItemDto[];
    },
    currentReturnId?: string,
  ) {
    const goodsReceipt = await tx.goodsReceiptHeader.findUnique({
      where: { id: dto.goodsReceiptId },
      include: {
        shop: {
          select: {
            id: true,
            companyId: true,
            shopName: true,
            company: { select: { companyName: true } },
          },
        },
        purchaseOrder: {
          select: {
            id: true,
            supplier: true,
          },
        },
        items: {
          include: {
            product: {
              select: {
                id: true,
                productCode: true,
                description: true,
              },
            },
          },
        },
      },
    });

    if (!goodsReceipt) throw new NotFoundException('Goods receipt not found');
    assertShopScope(user, goodsReceipt.shopId);
    if (goodsReceipt.status !== DocumentStatus.POSTED) {
      throw new BadRequestException('Only posted goods receipts can be returned');
    }
    if (dto.shopId && dto.shopId !== goodsReceipt.shopId) {
      throw new BadRequestException('shopId must match the selected goods receipt');
    }

    const supplierName = goodsReceipt.supplierName.trim();
    const expectedSupplier = goodsReceipt.purchaseOrder?.supplier?.trim();
    if (
      expectedSupplier &&
      expectedSupplier.localeCompare(supplierName, undefined, { sensitivity: 'accent' }) !== 0
    ) {
      throw new BadRequestException('Supplier master does not match the goods receipt source');
    }

    const supplier = goodsReceipt.shop.companyId
      ? await tx.supplier.findFirst({
          where: {
            companyId: goodsReceipt.shop.companyId,
            deletedAt: null,
            supplierName: { equals: supplierName, mode: 'insensitive' },
          },
          select: {
            id: true,
            supplierName: true,
            email: true,
          },
        })
      : null;

    if (!supplier) {
      throw new BadRequestException(
        `Supplier "${supplierName}" must exist in supplier master for return notices.`,
      );
    }

    const lineIds = dto.items.map((item) => item.goodsReceiptItemId);
    const uniqueLineIds = new Set(lineIds);
    if (uniqueLineIds.size !== lineIds.length) {
      throw new BadRequestException('Each goods receipt line can be selected only once per return');
    }

    const goodsReceiptItemMap = new Map(goodsReceipt.items.map((item) => [item.id, item]));
    const reservedByGrItem = new Map<string, Prisma.Decimal>();
    const existingLines = await tx.supplierReturnItem.findMany({
      where: {
        goodsReceiptItemId: { in: lineIds },
        header: {
          status: {
            in: [
              ReturnStatus.DRAFT,
              ReturnStatus.SUBMITTED,
              ReturnStatus.ACKNOWLEDGED,
              ReturnStatus.DONE,
              ReturnStatus.POSTED,
            ],
          },
          ...(currentReturnId ? { id: { not: currentReturnId } } : {}),
        },
      },
      select: {
        goodsReceiptItemId: true,
        quantity: true,
      },
    });

    for (const line of existingLines) {
      if (!line.goodsReceiptItemId) continue;
      const current = reservedByGrItem.get(line.goodsReceiptItemId) ?? new Prisma.Decimal(0);
      reservedByGrItem.set(line.goodsReceiptItemId, current.add(line.quantity));
    }

    let total = new Prisma.Decimal(0);
    const items = dto.items.map((item) => {
      const grItem = goodsReceiptItemMap.get(item.goodsReceiptItemId);
      if (!grItem) {
        throw new BadRequestException('All return items must belong to the selected goods receipt');
      }

      const returnQty = asMoney(item.returnQty);
      const alreadyReserved = reservedByGrItem.get(grItem.id) ?? new Prisma.Decimal(0);
      const availableQty = new Prisma.Decimal(grItem.quantity).sub(alreadyReserved);
      if (returnQty.gt(availableQty)) {
        throw new BadRequestException(
          `Return quantity exceeds available quantity for ${grItem.product.productCode}. Available: ${availableQty.toString()}`,
        );
      }

      const unitCost = new Prisma.Decimal(grItem.purchaseRate);
      const lineValue = roundMoney(returnQty.mul(unitCost));
      total = total.add(lineValue);

      return {
        goodsReceiptItemId: grItem.id,
        productId: grItem.productId,
        quantity: returnQty,
        grnQuantity: new Prisma.Decimal(grItem.quantity),
        uom: grItem.uom,
        unitCost: roundMoney(unitCost),
        lineValue,
        reasonCode: item.reasonCode,
        serialNumbers: cleanSerials(item.serialNumbers),
      };
    });

    // Priced as the receipt's bill priced these goods (else at the receipt's prices), with their GST.
    const priced = await this.priceSupplierReturn(tx, { shopId: goodsReceipt.shopId, supplierId: supplier.id, goodsReceiptId: goodsReceipt.id, items });
    return {
      goodsReceipt,
      supplier,
      supplierName,
      total: priced.totals.totalValue,
      totals: priced.totals,
      items: items.map((item, index) => ({ ...item, ...priced.rows[index] })),
    };
  }

  async createSupplierReturn(user: RequestUser, dto: CreateSupplierReturnDto) {
    const givenDate = dto.returnDate ? new Date(dto.returnDate) : null;
    if (givenDate) assertNotFuture(givenDate);
    const now = new Date();
    const key = dto.idempotencyKey?.trim() || undefined;
    // Scoped per company; only asked for when a key is sent (requests without one behave as before).
    const scope = key ? `supplier-return:create:company:${requireCompanyId(user)}` : '';
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint(payload);

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      // A retry with the same key (mobile 3.4: the first answer lost on the way) returns the return it made.
      await lockIdempotencyKey(tx, key, scope);
      const prior = await getIdempotentResult<{ supplierReturnId: string; fingerprint?: string }>(tx, key, scope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.supplierReturnId) {
        const existing = await tx.supplierReturn.findUnique({ where: { id: prior.supplierReturnId }, include: supplierReturnInclude });
        if (existing) {
          assertShopScope(user, existing.shopId);
          return existing;
        }
      }
      const draft = await this.resolveSupplierDraftData(tx, user, dto);
      // Undated: today in the receipt's shop's own calendar, numbered by the moment itself.
      const returnDate = givenDate ?? (await shopToday(tx, draft.goodsReceipt.shopId, now));
      const number = await this.numbers.nextConfiguredNumber(tx, {
        shopId: draft.goodsReceipt.shopId,
        docType: 'SRT',
        date: givenDate ?? now,
      });

      const created = await tx.supplierReturn.create({
        data: {
          returnNumber: number,
          returnDate,
          shopId: draft.goodsReceipt.shopId,
          supplierName: draft.supplierName,
          supplierId: draft.supplier.id,
          purchaseOrderId: draft.goodsReceipt.purchaseOrderId ?? null,
          goodsReceiptId: draft.goodsReceipt.id,
          supplierRef: dto.supplierRef?.trim() || null,
          remarks: dto.remarks?.trim() || null,
          internalCcEmail: dto.internalCcEmail?.trim() || null,
          status: ReturnStatus.DRAFT,
          ...draft.totals,
          createdById: user.id,
          items: { create: draft.items },
        },
        include: supplierReturnInclude,
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'SUPPLIER_RETURN',
          entityId: created.id,
          newValues: {
            returnNumber: created.returnNumber,
            goodsReceiptId: created.goodsReceiptId,
            supplierId: created.supplierId,
            totalValue: created.totalValue.toString(),
          },
        },
        tx,
      );

      await setIdempotentResult(tx, key, { supplierReturnId: created.id, fingerprint }, user.id, scope);
      return created;
    });
  }

  async updateSupplierReturn(user: RequestUser, id: string, dto: UpdateSupplierReturnDto) {
    const existing = await this.getSupplierReturnRecord(user, id);
    if (existing.status !== ReturnStatus.DRAFT) {
      throw new BadRequestException('Only draft supplier returns can be edited');
    }

    const resolvedItems =
      dto.items ??
      existing.items.map((item) => ({
        goodsReceiptItemId: item.goodsReceiptItemId ?? '',
        returnQty: Number(item.quantity),
        reasonCode: item.reasonCode ?? SupplierReturnReasonCode.DAMAGED,
        serialNumbers: item.serialNumbers,
      }));

    const resolvedGoodsReceiptId = dto.goodsReceiptId ?? existing.goodsReceiptId;
    if (!resolvedGoodsReceiptId) {
      throw new BadRequestException('goodsReceiptId is required');
    }

    const returnDate = dto.returnDate ? new Date(dto.returnDate) : new Date(existing.returnDate);
    assertNotFuture(returnDate);

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const draft = await this.resolveSupplierDraftData(
        tx,
        user,
        {
          goodsReceiptId: resolvedGoodsReceiptId,
          shopId: dto.shopId ?? existing.shopId,
          supplierRef: dto.supplierRef ?? existing.supplierRef ?? undefined,
          remarks: dto.remarks ?? existing.remarks ?? undefined,
          internalCcEmail: dto.internalCcEmail ?? existing.internalCcEmail ?? undefined,
          items: resolvedItems,
        },
        existing.id,
      );

      await tx.supplierReturnItem.deleteMany({ where: { returnId: id } });
      const updated = await tx.supplierReturn.update({
        where: { id },
        data: {
          returnDate,
          shopId: draft.goodsReceipt.shopId,
          supplierName: draft.supplierName,
          supplierId: draft.supplier.id,
          purchaseOrderId: draft.goodsReceipt.purchaseOrderId ?? null,
          goodsReceiptId: draft.goodsReceipt.id,
          supplierRef:
            (dto.supplierRef ?? existing.supplierRef ?? null)?.trim?.() ??
            dto.supplierRef ??
            existing.supplierRef ??
            null,
          remarks:
            (dto.remarks ?? existing.remarks ?? null)?.trim?.() ??
            dto.remarks ??
            existing.remarks ??
            null,
          internalCcEmail:
            (dto.internalCcEmail ?? existing.internalCcEmail ?? null)?.trim?.() ??
            dto.internalCcEmail ??
            existing.internalCcEmail ??
            null,
          ...draft.totals,
          updatedById: user.id,
          items: { create: draft.items },
        },
        include: supplierReturnInclude,
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'SUPPLIER_RETURN',
          entityId: updated.id,
          newValues: {
            goodsReceiptId: updated.goodsReceiptId,
            totalValue: updated.totalValue.toString(),
            itemCount: updated.items.length,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async uploadSupplierReturnImage(
    user: RequestUser,
    id: string,
    dto: UploadSupplierReturnImageDto,
    file: Express.Multer.File,
  ) {
    const ret = await this.getSupplierReturnRecord(user, id);
    if (ret.status !== ReturnStatus.DRAFT) {
      throw new BadRequestException('Images can only be uploaded while the return is in draft');
    }
    if (dto.returnItemId && !ret.items.some((item) => item.id === dto.returnItemId)) {
      throw new BadRequestException('Selected return item does not belong to this return order');
    }

    const stored = await this.returnImages.store(id, file, requireCompanyId(user));
    return this.prisma.supplierReturnImage.create({
      data: {
        returnId: id,
        returnItemId: dto.returnItemId ?? null,
        filePath: stored.filePath,
        publicUrl: stored.publicUrl,
        originalFilename: stored.originalFilename,
        mimeType: stored.mimeType,
        createdById: user.id,
      },
    });
  }

  async removeSupplierReturnImage(user: RequestUser, id: string, imageId: string) {
    const ret = await this.getSupplierReturnRecord(user, id);
    if (ret.status !== ReturnStatus.DRAFT) {
      throw new BadRequestException('Images can only be removed while the return is in draft');
    }

    const image = await this.prisma.supplierReturnImage.findFirst({
      where: { id: imageId, returnId: id },
    });
    if (!image) throw new NotFoundException('Return image not found');

    await this.prisma.supplierReturnImage.delete({ where: { id: image.id } });
    await this.returnImages.remove(image.filePath, requireCompanyId(user));
    return { deleted: true, id: image.id };
  }

  private buildSupplierReturnEmailContent(ret: SupplierReturnRecord, acknowledgementUrl: string) {
    return {
      supplierName: ret.supplier?.supplierName ?? ret.supplierName,
      returnNumber: ret.returnNumber,
      returnDate: ret.returnDate.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
      grNumber: ret.goodsReceipt?.grNumber ?? '—',
      shopName: ret.shop.shopName,
      companyName: ret.shop.company?.companyName ?? 'Softdigit Consulting',
      supplierRef: ret.supplierRef,
      remarks: ret.remarks,
      acknowledgementUrl,
      lines: ret.items.map((item) => ({
        code: item.product?.productCode ?? item.goodsReceiptItem?.product?.productCode ?? item.productId,
        description:
          item.product?.description ?? item.goodsReceiptItem?.product?.description ?? '',
        grnQuantity: item.grnQuantity?.toString() ?? item.goodsReceiptItem?.quantity.toString() ?? '0',
        returnQuantity: item.quantity.toString(),
        reason: reasonLabel(item.reasonCode),
        imageCount: item.images.length,
      })),
    };
  }

  async submitSupplierReturn(user: RequestUser, id: string) {
    const ret = await this.getSupplierReturnRecord(user, id);
    if (ret.status !== ReturnStatus.DRAFT) {
      throw new BadRequestException('Only draft supplier returns can be submitted');
    }
    if (!ret.items.length) {
      throw new BadRequestException('Add at least one return line before submitting');
    }
    const supplierEmail = ret.supplier?.email?.trim();
    if (!supplierEmail) {
      throw new BadRequestException(
        `Supplier "${ret.supplierName}" must have an email address before submitting a return notice.`,
      );
    }

    const ackToken = randomBytes(24).toString('hex');
    const ackTokenHash = hashToken(ackToken);
    const acknowledgementUrl = buildSupplierReturnAckUrl(this.config, ackToken);

    const content = this.buildSupplierReturnEmailContent(ret, acknowledgementUrl);
    const defaults = returnNoticeDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      ret.shopId,
      'supplier_return_notice',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Supplier return email notifications are disabled in settings.');
    }
    if (!ret.shop.companyId) {
      throw new BadRequestException('Shop is not linked to a company');
    }

    const delivery = await this.documentEmail.sendGoodsReturnEmail(user, {
      returnId: id,
      companyId: ret.shop.companyId,
      shopId: ret.shopId,
      recipient: supplierEmail,
      content,
      prepared,
      documentNumber: ret.returnNumber,
      trigger: DocumentEmailTrigger.AUTO,
      cc: ret.internalCcEmail?.trim() || undefined,
    });

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.supplierReturn.update({
        where: { id },
        data: {
          status: ReturnStatus.SUBMITTED,
          submittedAt: new Date(),
          emailSentAt: delivery.sent ? new Date() : null,
          ackTokenHash,
          emailMessageId: null,
          updatedById: user.id,
        },
        include: supplierReturnInclude,
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'SUPPLIER_RETURN',
          entityId: updated.id,
          newValues: {
            status: updated.status,
            emailSentAt: updated.emailSentAt?.toISOString(),
          },
        },
        tx,
      );

      return updated;
    });
  }

  async sendSupplierReturnNotice(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const ret = await this.getSupplierReturnRecord(user, id);
    if (ret.status === ReturnStatus.DRAFT) {
      throw new BadRequestException('Submit the return before resending the notice email');
    }
    const supplierEmail = ret.supplier?.email?.trim();
    if (!supplierEmail) {
      throw new BadRequestException(
        `Supplier "${ret.supplierName}" must have an email address before sending a return notice.`,
      );
    }
    if (!ret.shop.companyId) {
      throw new BadRequestException('Shop is not linked to a company');
    }

    const ackToken = randomBytes(24).toString('hex');
    const acknowledgementUrl = buildSupplierReturnAckUrl(this.config, ackToken);
    const content = this.buildSupplierReturnEmailContent(ret, acknowledgementUrl);
    const defaults = returnNoticeDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      ret.shopId,
      'supplier_return_notice',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Supplier return email notifications are disabled in settings.');
    }

    const trigger = options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL;
    const delivery = await this.documentEmail.sendGoodsReturnEmail(user, {
      ...sendExtras(options, { supplierId: ret.supplierId }),
      returnId: id,
      companyId: ret.shop.companyId,
      shopId: ret.shopId,
      recipient: supplierEmail,
      content,
      prepared,
      documentNumber: ret.returnNumber,
      trigger,
      cc: ret.internalCcEmail?.trim() || undefined,
    });

    if (delivery.sent || delivery.queued) {
      await this.prisma.supplierReturn.update({
        where: { id },
        data: {
          ackTokenHash: hashToken(ackToken),
          emailSentAt: delivery.sent ? new Date() : ret.emailSentAt,
          updatedById: user.id,
        },
      });
    }

    return delivery;
  }

  async cancelSupplierReturn(user: RequestUser, id: string) {
    const ret = await this.getSupplierReturnRecord(user, id);
    if (ret.status === ReturnStatus.CANCELLED) return ret;
    if (ret.status === ReturnStatus.DONE || ret.status === ReturnStatus.POSTED) {
      throw new BadRequestException('Posted supplier returns cannot be cancelled');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.supplierReturn.update({
        where: { id },
        data: {
          status: ReturnStatus.CANCELLED,
          updatedById: user.id,
        },
        include: supplierReturnInclude,
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'SUPPLIER_RETURN',
          entityId: updated.id,
          newValues: { status: updated.status },
        },
        tx,
      );
      return updated;
    });
  }

  private async postSupplierReturnStock(
    tx: Prisma.TransactionClient,
    ret: SupplierReturnRecord,
    userId: string,
    remarks: string,
  ) {
    const shop = await tx.shop.findUnique({
      where: { id: ret.shopId },
      select: { costingMethod: true },
    });
    const method = shop?.costingMethod ?? CostingMethod.AVERAGE;

    let stockValue = new Prisma.Decimal(0);
    // B3.7c: a serialised product goes back by serial.
    const serialsCompany = await this.serialsCompany(tx, ret.shopId);
    for (const line of ret.items) {
      if (serialsCompany) {
        await this.serials!.move(tx, {
          companyId: serialsCompany,
          productId: line.productId,
          quantity: line.quantity,
          serials: line.serialNumbers,
          from: [SerialNumberStatus.IN_STOCK],
          fromShopId: ret.shopId,
          to: { status: SerialNumberStatus.RETURNED },
          event: 'RETURNED_TO_SUPPLIER',
          document: { type: 'SUPPLIER_RETURN', id: ret.id, number: ret.returnNumber },
          userId,
          label: 'A return line',
        });
      }
      // Leaves at the cost it carries in stock; any difference from the
      // supplier's price is a purchase variance, not a stock value.
      const out = await this.valuation.postOutflow(tx, {
        type: TransactionType.GOODS_ISSUE,
        ref: ret.returnNumber,
        date: ret.returnDate,
        shopId: ret.shopId,
        productId: line.productId,
        qty: new Prisma.Decimal(line.quantity),
        method,
        remarks,
        sourceType: 'SUPPLIER_RETURN',
        sourceId: ret.id,
        sourceLineId: line.id,
        idempotencyKey: `sup-ret:${ret.id}:${line.id}`,
        userId,
      });
      stockValue = stockValue.add(out.movement.value ?? 0);
    }
    // What the return is worth, worked out again now that the goods have left: the supplier's bill prices and GST
    // for them (else the receipt's prices, GST at the items' rates), so the debit matches what the bill charged.
    const priced = await this.priceSupplierReturn(tx, { shopId: ret.shopId, supplierId: ret.supplierId, goodsReceiptId: ret.goodsReceiptId, items: ret.items });
    await tx.supplierReturn.update({
      where: { id: ret.id },
      data: {
        ...priced.totals,
        items: { update: ret.items.map((item, index) => ({ where: { id: item.id }, data: priced.rows[index] })) },
      },
    });
    // The goods have left: the return is a debit note against the supplier's bill (RET-06), GST included.
    await applyDebitToSupplierBill(tx, { ...ret, totalValue: priced.totals.totalValue }, userId);

    // Books active: the supplier owes the return back (Dr Creditors, whether or not a bill took it yet: a bill that
    // comes later credits them in full), the stock leaves at cost (Cr Stock In Hand), the input tax the bill claimed
    // is given up (on its tax accounts; under reverse charge both RCM sides reverse), and the difference is a
    // purchase variance. With no supplier recorded the return reduces Stock Received But Not Billed.
    const accounts = priced.taxTemplateId ? await templateAccounts(tx, priced.taxTemplateId) : undefined;
    await this.stockVouchers.post(tx, {
      shopId: ret.shopId,
      sourceType: 'SUPPLIER_RETURN',
      sourceId: ret.id,
      sourceEvent: 'POST',
      postingDate: ret.returnDate,
      reference: ret.returnNumber,
      description: `Supplier return ${ret.returnNumber} to ${ret.supplierName}`,
      createdById: userId,
      lines: supplierReturnVoucherLines({ shopId: ret.shopId, supplierId: ret.supplierId, ...priced.totals, items: priced.rows }, stockValue, accounts),
    });
  }

  async postSupplierReturn(user: RequestUser, id: string) {
    const ret = await this.getSupplierReturnRecord(user, id);
    if (ret.status === ReturnStatus.POSTED || ret.status === ReturnStatus.DONE) return ret;
    if (ret.goodsReceiptId) {
      throw new BadRequestException(
        'Goods-receipt return orders must be acknowledged by the supplier before stock is deducted',
      );
    }
    if (ret.status !== ReturnStatus.DRAFT) {
      throw new BadRequestException(`Cannot post return in status ${ret.status}`);
    }

    return this.prisma.$transaction(async (tx) => {
      const transitioned = await tx.supplierReturn.updateMany({
        where: { id, status: ReturnStatus.DRAFT },
        data: { status: ReturnStatus.POSTED, postedAt: new Date(), updatedById: user.id },
      });
      if (transitioned.count === 0) {
        throw new ConflictException('Supplier return state changed concurrently');
      }
      await this.postSupplierReturnStock(tx, ret, user.id, 'Supplier return');
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'SUPPLIER_RETURN',
          entityId: ret.id,
          newValues: { status: ReturnStatus.POSTED },
        },
        tx,
      );
      return tx.supplierReturn.findUniqueOrThrow({
        where: { id },
        include: supplierReturnInclude,
      });
    });
  }

  async manuallyAcknowledgeSupplierReturn(user: RequestUser, id: string) {
    const ret = await this.getSupplierReturnRecord(user, id);
    if (ret.status === ReturnStatus.DONE || ret.status === ReturnStatus.POSTED) {
      return ret;
    }
    if (ret.status !== ReturnStatus.SUBMITTED) {
      throw new BadRequestException(
        `Only submitted returns can be manually accepted (current status: ${ret.status})`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const transitioned = await tx.supplierReturn.updateMany({
        where: { id, status: ReturnStatus.SUBMITTED },
        data: {
          status: ReturnStatus.ACKNOWLEDGED,
          acknowledgedAt: new Date(),
        },
      });
      if (transitioned.count === 0) {
        throw new ConflictException('Supplier return state changed concurrently');
      }

      await this.postSupplierReturnStock(tx, ret, user.id, 'Supplier return manually accepted');
      const updated = await tx.supplierReturn.update({
        where: { id },
        data: {
          status: ReturnStatus.DONE,
          postedAt: new Date(),
          updatedById: user.id,
        },
        include: supplierReturnInclude,
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'SUPPLIER_RETURN',
          entityId: updated.id,
          newValues: {
            status: updated.status,
            acknowledgedAt: updated.acknowledgedAt?.toISOString(),
            postedAt: updated.postedAt?.toISOString(),
            manualAcknowledge: true,
          },
        },
        tx,
      );

      return updated;
    });
  }

  private async findSupplierReturnByToken(token: string) {
    const ackTokenHash = hashToken(token);
    const ret = await this.prisma.supplierReturn.findFirst({
      where: { ackTokenHash },
      include: supplierReturnInclude,
    });
    if (!ret) {
      throw new NotFoundException('This acknowledgement link is invalid or has expired');
    }
    // These routes have no user, so ModuleEnabledGuard skips them; the token names the company.
    if (ret.shop.companyId) {
      await this.modules.assertEnabled(ret.shop.companyId, ret.shopId, 'returns');
    }
    return ret;
  }

  private toSupplierReturnPortalView(ret: SupplierReturnRecord) {
    return {
      id: ret.id,
      returnNumber: ret.returnNumber,
      returnDate: ret.returnDate,
      status: ret.status,
      canAcknowledge: ret.status === ReturnStatus.SUBMITTED,
      acknowledgedAt: ret.acknowledgedAt,
      postedAt: ret.postedAt,
      supplierName: ret.supplier?.supplierName ?? ret.supplierName,
      grNumber: ret.goodsReceipt?.grNumber ?? '—',
      shopName: ret.shop.shopName,
      supplierRef: ret.supplierRef,
      remarks: ret.remarks,
      items: ret.items.map((item) => ({
        id: item.id,
        productCode: item.product?.productCode ?? item.goodsReceiptItem?.product?.productCode ?? '',
        description:
          item.product?.description ?? item.goodsReceiptItem?.product?.description ?? '',
        grnQuantity: item.grnQuantity?.toString() ?? item.goodsReceiptItem?.quantity.toString() ?? '0',
        returnQuantity: item.quantity.toString(),
        reason: reasonLabel(item.reasonCode),
        images: item.images.map((image) => ({
          id: image.id,
          url: image.publicUrl,
          filename: image.originalFilename,
        })),
      })),
    };
  }

  async getSupplierReturnPublic(token: string) {
    const ret = await this.findSupplierReturnByToken(token);
    return this.toSupplierReturnPortalView(ret);
  }

  async acknowledgeSupplierReturn(token: string) {
    const ret = await this.findSupplierReturnByToken(token);
    if (ret.status === ReturnStatus.DONE || ret.status === ReturnStatus.POSTED) {
      return {
        message: 'This return notice has already been acknowledged and stock has already been adjusted.',
        returnOrder: this.toSupplierReturnPortalView(ret),
      };
    }
    if (ret.status !== ReturnStatus.SUBMITTED) {
      throw new BadRequestException('This return notice is no longer awaiting acknowledgement');
    }

    const userId = ret.createdById ?? ret.updatedById;
    if (!userId) {
      throw new BadRequestException('Return order is missing its creator reference');
    }

    return this.prisma.$transaction(async (tx) => {
      const transitioned = await tx.supplierReturn.updateMany({
        where: { id: ret.id, status: ReturnStatus.SUBMITTED },
        data: {
          status: ReturnStatus.ACKNOWLEDGED,
          acknowledgedAt: new Date(),
        },
      });

      if (transitioned.count === 0) {
        const latest = await tx.supplierReturn.findUnique({
          where: { id: ret.id },
          include: supplierReturnInclude,
        });
        if (!latest) {
          throw new NotFoundException('Supplier return not found');
        }
        return {
          message: 'This return notice has already been acknowledged and stock has already been adjusted.',
          returnOrder: this.toSupplierReturnPortalView(latest),
        };
      }

      await this.postSupplierReturnStock(tx, ret, userId, 'Supplier return acknowledged');
      const updated = await tx.supplierReturn.update({
        where: { id: ret.id },
        data: {
          status: ReturnStatus.DONE,
          postedAt: new Date(),
          updatedById: userId,
        },
        include: supplierReturnInclude,
      });

      await this.audit.log(
        {
          companyId: ret.shop.companyId!,
          userId,
          action: AuditAction.POST,
          entityType: 'SUPPLIER_RETURN',
          entityId: updated.id,
          newValues: {
            status: updated.status,
            acknowledgedAt: updated.acknowledgedAt?.toISOString(),
            postedAt: updated.postedAt?.toISOString(),
          },
        },
        tx,
      );

      return {
        message: 'Thank you. Your acknowledgement has been recorded and stock has been adjusted.',
        returnOrder: this.toSupplierReturnPortalView(updated),
      };
    });
  }

  async getSupplierReturn(user: RequestUser, id: string) {
    return this.getSupplierReturnRecord(user, id);
  }

  async listCustomerReturns(user: RequestUser) {
    return this.prisma.customerReturn.findMany({
      where: { shop: shopListWhere(user) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { customer: true },
    });
  }

  async listSupplierReturns(user: RequestUser) {
    return this.prisma.supplierReturn.findMany({
      where: { shop: shopListWhere(user) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: supplierReturnInclude,
    });
  }
}

/** The GST and cess a posted return reverses, summed from its lines, for its credit note. */
function sumReturnGst(items: Array<{ taxableValue: Prisma.Decimal; cgstAmount: Prisma.Decimal; sgstAmount: Prisma.Decimal; igstAmount: Prisma.Decimal; cessAmount: Prisma.Decimal }>) {
  const add = (pick: (i: (typeof items)[number]) => Prisma.Decimal) =>
    roundMoney(items.reduce((sum, i) => sum.add(pick(i)), new Prisma.Decimal(0)));
  return {
    taxableValue: add((i) => i.taxableValue),
    cgstAmount: add((i) => i.cgstAmount),
    sgstAmount: add((i) => i.sgstAmount),
    igstAmount: add((i) => i.igstAmount),
    cessAmount: add((i) => i.cessAmount),
  };
}

/**
 * Apply up to `amount` (default: all) of a credit note's unapplied credit to an
 * invoice's open balance. Both rows are updated only if unchanged since read, so a
 * concurrent payment or application can't double-settle; that surfaces as 409.
 * Returns the amount applied (0 when the invoice is already settled).
 */
export async function applyCreditToInvoice(
  tx: Prisma.TransactionClient,
  args: { creditNoteId: string; invoiceId: string; userId: string; amount?: Prisma.Decimal },
  /** Called inside the transaction when this credit settles the invoice in full. */
  onSettled?: (invoice: SettledInvoice) => Promise<void>,
): Promise<Prisma.Decimal> {
  const note = await tx.creditNote.findUniqueOrThrow({ where: { id: args.creditNoteId } });
  if (note.status === CreditNoteStatus.VOID) throw new BadRequestException('Cannot apply a voided credit note');
  const invoice = await tx.invoiceHeader.findUniqueOrThrow({ where: { id: args.invoiceId } });
  if (invoice.customerId !== note.customerId || invoice.shopId !== note.shopId) {
    throw new BadRequestException('Credit can only be applied to an invoice of the same customer and shop');
  }
  if (invoice.status === InvoiceStatus.VOID) throw new BadRequestException('Cannot apply credit to a voided invoice');
  await assertBaseCurrencyInvoice(tx, invoice, 'Credit');
  await assertNoLiveDeferral(tx, invoice, 'Credit');
  const available = roundMoney(new Prisma.Decimal(note.amount).sub(note.appliedAmt));
  const open = invoiceOpenBalance(invoice);
  const wanted = args.amount ?? available;
  if (wanted.gt(available)) throw new BadRequestException(`Only ${available.toString()} of this credit note is unapplied`);
  const applied = Prisma.Decimal.min(wanted, open);
  if (applied.lte(0)) return new Prisma.Decimal(0);

  const credited = roundMoney(new Prisma.Decimal(invoice.creditedValue).add(applied));
  const settled = new Prisma.Decimal(invoice.paidValue).add(credited).gte(invoice.totalValue);
  const inv = await tx.invoiceHeader.updateMany({
    where: { id: invoice.id, paidValue: invoice.paidValue, creditedValue: invoice.creditedValue },
    data: {
      creditedValue: credited,
      status: settled ? InvoiceStatus.PAID : InvoiceStatus.PARTIALLY_PAID,
      updatedById: args.userId,
    },
  });
  const cn = await tx.creditNote.updateMany({
    where: { id: note.id, appliedAmt: note.appliedAmt },
    data: {
      appliedAmt: roundMoney(new Prisma.Decimal(note.appliedAmt).add(applied)),
      status: new Prisma.Decimal(note.appliedAmt).add(applied).gte(note.amount) ? CreditNoteStatus.APPLIED : note.status,
      updatedById: args.userId,
    },
  });
  if (inv.count !== 1 || cn.count !== 1) throw new ConflictException('Invoice or credit note changed concurrently; retry');
  if (settled && onSettled) await onSettled(invoice);
  return applied;
}

/**
 * Set a supplier return's value against the open bill for the same goods receipt
 * (or purchase order), at most that bill's open balance (RET-06, #210). What is
 * set off is recorded on the return as its debit note; with no open bill nothing
 * is set off and the return stays a credit on the supplier's statement.
 */
export async function applyDebitToSupplierBill(
  tx: Prisma.TransactionClient,
  ret: { id: string; shopId: string; supplierId: string | null; goodsReceiptId: string | null; purchaseOrderId: string | null; totalValue: Prisma.Decimal.Value },
  userId: string | null,
): Promise<Prisma.Decimal> {
  const links = [
    ...(ret.goodsReceiptId ? [{ goodsReceiptId: ret.goodsReceiptId }] : []),
    ...(ret.purchaseOrderId ? [{ purchaseOrderId: ret.purchaseOrderId }] : []),
  ];
  if (links.length === 0 || new Prisma.Decimal(ret.totalValue).lte(0)) return new Prisma.Decimal(0);
  const bills = await tx.supplierBillHeader.findMany({
    where: {
      shopId: ret.shopId,
      ...(ret.supplierId ? { supplierId: ret.supplierId } : {}),
      status: { in: [SupplierBillStatus.ISSUED, SupplierBillStatus.PARTIALLY_PAID] },
      // Not against a foreign-currency bill (only a rate makes one): the return stays a credit on the supplier's account (6.1c).
      fxRateUsed: null,
      OR: links,
    },
    orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }],
  });
  // Prefer the bill for the same goods receipt.
  const bill =
    bills.find((b) => ret.goodsReceiptId && b.goodsReceiptId === ret.goodsReceiptId && supplierBillOpenBalance(b).gt(0)) ??
    bills.find((b) => supplierBillOpenBalance(b).gt(0));
  if (!bill) return new Prisma.Decimal(0);

  const applied = Prisma.Decimal.min(roundMoney(new Prisma.Decimal(ret.totalValue)), supplierBillOpenBalance(bill));
  const debited = roundMoney(new Prisma.Decimal(bill.debitedValue).add(applied));
  // Settled once payments and returns cover what the supplier is owed: the bill less its TDS.
  const settled = new Prisma.Decimal(bill.paidValue).add(debited).gte(new Prisma.Decimal(bill.totalValue).sub(bill.tdsAmount ?? 0));
  const updated = await tx.supplierBillHeader.updateMany({
    where: { id: bill.id, paidValue: bill.paidValue, debitedValue: bill.debitedValue },
    data: {
      debitedValue: debited,
      status: settled ? SupplierBillStatus.PAID : SupplierBillStatus.PARTIALLY_PAID,
      updatedById: userId,
    },
  });
  if (updated.count !== 1) throw new ConflictException('Supplier bill changed concurrently; retry');
  await tx.supplierReturn.update({ where: { id: ret.id }, data: { debitedAmount: applied, supplierBillId: bill.id } });
  return applied;
}
