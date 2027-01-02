import { ModuleAccessService } from '../../common/config/module-access.service';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { SerialNumberStatus } from '@prisma/client';
import { SerialNumbersService, cleanSerials } from '../serials/serial-numbers.service';
import { ConfigService } from '@nestjs/config';
import {
  AuditAction,
  CostingMethod,
  DocumentEmailTrigger,
  DocumentStatus,
  GstSupplyType,
  InvoiceStatus,
  PosShiftStatus,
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
import { pageOrWhole, type PageQuery } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { computeSalesOrderLineTotals } from '../../common/utils/sales-order-gst';
import { invoiceOpenBalance } from '../../common/utils/invoice-balance';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { assertShopScope, requireCompanyId, shopListWhere } from '../../common/utils/shop-scope';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { BILLING_PORT, type BillingPort, type ReturnBill } from '../../common/ledger-port/billing-port';
import { methodKey } from '../../common/finance/takings';
import { POS_SERVICE_PLACEHOLDER } from '../pos/service-placeholder';
import { assertLeftToReturn, billAvailability, billParts, PAISA, pricedBill, roundingOf } from './bill-return';
import { CreateCustomerRefundDto } from './dto/create-customer-refund.dto';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import { DocumentNumberService } from '../stock/document-number.service';
import { LowStockService } from '../stock/low-stock.service';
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
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import { holdSave, rememberSave, replayOr, savedId, saveSlot, type SaveSlot } from '../../common/utils/saves';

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

/** Who may take a return that names no bill and no order. */
const NO_BILL_PERMISSION = 'returns:no_bill';

/** A return as asked for, whether just sent or read back from a saved draft. */
type ReturnRequest = {
  customerId: string;
  invoiceId?: string | null;
  salesOrderId?: string | null;
  items: Array<{
    productId: string;
    quantity: number;
    unitPrice?: number;
    billLineNo?: number | null;
    uom?: string;
    condition?: ReturnCondition;
    serialNumbers?: string[];
  }>;
};

type CheckOptions = { lock?: boolean; excludeReturnId?: string; postedOnly?: boolean };

type ReturnTotals = Record<'taxableValue' | 'cgstAmount' | 'sgstAmount' | 'igstAmount' | 'cessAmount' | 'totalValue', Prisma.Decimal>;

type WorkedReturn = {
  salesOrderId: string | null;
  bill: ReturnBill | null;
  items: Prisma.CustomerReturnItemUncheckedCreateWithoutHeaderInput[];
  totals: ReturnTotals;
  /** With a draft being posted: for each of its lines, the most those units of the bill may still come to. */
  most?: ReturnTotals[];
  /** With a draft being posted: how far the rounding of the bill's posted returns may have moved that. */
  rounding?: Prisma.Decimal;
};

type PricedLine = {
  item: ReturnRequest['items'][number];
  price: Prisma.Decimal;
  uom: string;
  billLineNo: number | null;
  rates?: { cgstRate: number; sgstRate: number; igstRate: number; cessRate: number; cessPerUnit: number };
};

function priceOf(item: ReturnRequest['items'][number]) {
  if (item.unitPrice === undefined || item.unitPrice === null) throw new BadRequestException('Give the price of each returned item');
  return asMoney(item.unitPrice);
}

/** The rows and totals of a return: GST and cess reversed at the rates charged, on the sale's own pricing basis. */
function priceReturn(lines: PricedLine[], supplyType?: GstSupplyType, pricesIncludeTax = false) {
  const zero = new Prisma.Decimal(0);
  const totals: ReturnTotals = { taxableValue: zero, cgstAmount: zero, sgstAmount: zero, igstAmount: zero, cessAmount: zero, totalValue: zero };
  const items = lines.map(({ item, price, uom, billLineNo, rates }): Prisma.CustomerReturnItemUncheckedCreateWithoutHeaderInput => {
    const t = computeSalesOrderLineTotals(
      {
        quantity: Number(item.quantity),
        unitPrice: price,
        cgstRate: rates?.cgstRate ?? 0,
        sgstRate: rates?.sgstRate ?? 0,
        igstRate: rates?.igstRate ?? 0,
        cessRate: rates?.cessRate ?? 0,
        cessPerUnit: rates?.cessPerUnit ?? 0,
        pricesIncludeTax,
      },
      supplyType,
    );
    totals.taxableValue = totals.taxableValue.add(t.taxable);
    totals.cgstAmount = totals.cgstAmount.add(t.cgstAmount);
    totals.sgstAmount = totals.sgstAmount.add(t.sgstAmount);
    totals.igstAmount = totals.igstAmount.add(t.igstAmount);
    totals.cessAmount = totals.cessAmount.add(t.cessAmount);
    totals.totalValue = totals.totalValue.add(t.lineValue);
    return {
      productId: item.productId,
      quantity: t.quantity,
      uom,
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
      condition: item.condition ?? ReturnCondition.SELLABLE,
      serialNumbers: cleanSerials(item.serialNumbers),
      ...(billLineNo === null ? {} : { billLineNo }),
    };
  });
  totals.totalValue = roundMoney(totals.totalValue);
  return { items, totals };
}

/** A saved draft, asked for again, to check it before it is posted. */
function requestOf(ret: {
  customerId: string;
  invoiceId: string | null;
  salesOrderId: string | null;
  items: Array<{ productId: string; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; billLineNo: number | null }>;
}): ReturnRequest {
  return {
    customerId: ret.customerId,
    invoiceId: ret.invoiceId,
    salesOrderId: ret.salesOrderId,
    items: ret.items.map((item) => ({ productId: item.productId, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice), billLineNo: item.billLineNo })),
  };
}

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
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
    @Inject(BILLING_PORT) private readonly billing: BillingPort,
    /** B3.7c: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
    /** Absent in hand-built unit tests. */
    @Optional() private readonly lowStock?: LowStockService,
  ) {}

  /** B3.7c: whether serialised products move by serial for this shop's company (serials module). */
  private async serialsCompany(tx: Prisma.TransactionClient, shopId: string): Promise<string | null> {
    if (!this.serials) return null;
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
    return shop?.companyId && (await this.serials.enabled(shop.companyId, shopId)) ? shop.companyId : null;
  }

  // -- Customer returns -----------------------------------------------------

  /** The service where a transaction client is asked for: reads that need no transaction of their own. */
  private get db() {
    return this.prisma as unknown as Prisma.TransactionClient;
  }

  /**
   * A customer return checked and priced: against the bill's own lines when it names a bill, else against its sales
   * order's lines, else (no bill and no order: owners and managers only) as given, with no GST. Inside the saving
   * transaction `lock` holds the bill and its order, so two returns of one sale are checked one after the other.
   */
  private async workOutReturn(
    db: Prisma.TransactionClient,
    user: RequestUser,
    shopId: string,
    request: ReturnRequest,
    opts: CheckOptions = {},
  ): Promise<WorkedReturn> {
    const customer = await db.customer.findUnique({
      where: { id: request.customerId },
      select: { shopId: true },
    });
    if (!customer || customer.shopId !== shopId) {
      throw new BadRequestException('Customer must belong to the selected shop');
    }
    if (request.invoiceId) return this.workOutBillReturn(db, shopId, request, request.invoiceId, opts);
    if (request.salesOrderId) return this.workOutOrderReturn(db, shopId, request, request.salesOrderId, opts);
    if (!user.permissions?.includes(NO_BILL_PERMISSION)) {
      throw new ForbiddenException('Only an owner or a manager can take a return without a bill. Choose the bill it was sold on.');
    }
    // A return with no sale carries no GST (a GST credit note needs the original invoice).
    const lines = request.items.map((item) => ({ item, price: priceOf(item), uom: item.uom ?? 'UNIT', billLineNo: null }));
    return { salesOrderId: null, bill: null, ...priceReturn(lines) };
  }

  /** Each line against a line of the bill: sold on it, not yet returned or credited, and at no more than was paid. */
  private async workOutBillReturn(
    db: Prisma.TransactionClient,
    shopId: string,
    request: ReturnRequest,
    invoiceId: string,
    opts: CheckOptions,
  ): Promise<WorkedReturn> {
    const bill = await this.billing.billForReturn(db, invoiceId, { lock: opts.lock });
    if (!bill || bill.shopId !== shopId || bill.customerId !== request.customerId) {
      throw new BadRequestException('Invoice must belong to this shop and customer');
    }
    if (bill.refusal) throw new BadRequestException(bill.refusal);
    if (request.salesOrderId && request.salesOrderId !== bill.salesOrderId) {
      throw new BadRequestException('Invoice and sales order do not match');
    }
    const earlier = await this.earlierBillReturns(db, bill, opts);
    const availability = billAvailability(bill, earlier);
    // Only posted returns are read when a draft is posted. Each rounded its amounts, and the units left absorb it.
    const rounding = roundingOf(opts.postedOnly ? earlier.length : 0);
    const asked = billParts(pricedBill(bill, availability), availability, request.items).map(({ item: sent, line, billLineNo, quantity, serialNumbers, ceiling }) => {
      const item = { ...sent, quantity: quantity.toNumber(), ...(serialNumbers ? { serialNumbers } : {}) };
      const net = new Prisma.Decimal(line.netUnitPrice);
      const most = roundMoney(net);
      const given = item.unitPrice === undefined ? most : asMoney(item.unitPrice);
      // A draft being posted is posted with the amounts it holds, so nothing of it can be brought down to a lower line.
      // Its price was saved rounded, so a paisa over passes here, and what the returns posted since have rounded: its
      // amounts are checked line by line when it is posted.
      const limit = opts.postedOnly ? most.add(PAISA).add(rounding) : ceiling;
      if (given.gt(limit)) {
        throw new BadRequestException(
          `Return price cannot exceed the net price the product was sold at (${limit.toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN).toString()} ${bill.pricesIncludeTax ? 'including' : 'before'} GST${bill.credited.length ? ', after the credit notes on this bill' : ''})`,
        );
      }
      const rates = {
        cgstRate: Number(line.cgstRate),
        sgstRate: Number(line.sgstRate),
        igstRate: Number(line.igstRate),
        cessRate: Number(line.cessRate),
        cessPerUnit: Number(line.cessPerUnit),
      };
      // At the full price, the unrounded one: a whole line then comes back at exactly what it was billed.
      return { item, from: sent, price: given.gte(most) ? net : given, full: net, uom: line.uom, billLineNo, rates };
    });
    assertLeftToReturn(
      availability,
      asked.map(({ item, billLineNo }) => ({ productId: item.productId, billLineNo, quantity: asMoney(item.quantity) })),
    );
    if (bill.salesOrderId) await this.assertWithinOrder(db, bill.salesOrderId, request, opts);
    const atFull = (sent: ReturnRequest['items'][number]) => asked.filter((line) => line.from === sent).map((line) => ({ ...line, price: line.full }));
    const most = opts.postedOnly ? request.items.map((sent) => priceReturn(atFull(sent), bill.supplyType, bill.pricesIncludeTax).totals) : undefined;
    return { salesOrderId: bill.salesOrderId, bill, most, rounding, ...priceReturn(asked, bill.supplyType, bill.pricesIncludeTax) };
  }

  /** The earlier returns that count against what is left: posted ones only when a draft is being posted. */
  private countedReturns(opts: CheckOptions) {
    return {
      status: opts.postedOnly ? ReturnStatus.POSTED : { not: ReturnStatus.CANCELLED },
      ...(opts.excludeReturnId ? { id: { not: opts.excludeReturnId } } : {}),
    };
  }

  /** The lines of this bill's returns, and of returns that named only its order when it is the order's one bill. */
  private async earlierBillReturns(db: Prisma.TransactionClient, bill: ReturnBill, opts: CheckOptions) {
    const onlyBill = bill.salesOrderId
      ? (await db.invoiceHeader.count({ where: { salesOrderId: bill.salesOrderId, status: { not: InvoiceStatus.VOID } } })) <= 1
      : false;
    const rows = await db.customerReturnItem.findMany({
      where: {
        header: {
          ...this.countedReturns(opts),
          OR: [{ invoiceId: bill.id }, ...(onlyBill ? [{ invoiceId: null, salesOrderId: bill.salesOrderId }] : [])],
        },
      },
      select: { productId: true, billLineNo: true, quantity: true, taxableValue: true, lineValue: true, cessAmount: true, header: { select: { status: true } } },
    });
    return rows.map(({ productId, billLineNo, quantity, taxableValue, lineValue, cessAmount, header }) => ({
      productId,
      billLineNo,
      quantity,
      value: bill.pricesIncludeTax ? lineValue : taxableValue,
      cess: cessAmount,
      posted: header?.status !== ReturnStatus.DRAFT,
    }));
  }

  /**
   * A draft holds the amounts it was saved with, and a credit note or another return may have come since: each of its
   * lines must still be within what is left of the bill lines it comes from, to a paisa and the rounding of the returns
   * posted before it. One line priced low makes no room for another. `most` is in the order of `items`.
   */
  private assertStillWithinBill(
    items: Array<{ taxableValue: Prisma.Decimal; lineValue: Prisma.Decimal; cessAmount: Prisma.Decimal }>,
    most: ReturnTotals[],
    rounding: Prisma.Decimal,
    pricesIncludeTax: boolean,
  ) {
    const over = (saved: Prisma.Decimal.Value | null | undefined, limit: Prisma.Decimal, slack: Prisma.Decimal) =>
      new Prisma.Decimal(saved ?? 0).sub(limit).gt(PAISA.add(slack));
    // With tax in the price, a return's cess is what two roundings leave, so it can be twice as far out.
    const cessRounding = pricesIncludeTax ? rounding.mul(2) : rounding;
    const exceeds = items.some((item, at) => {
      const value = pricesIncludeTax ? over(item.lineValue, most[at].totalValue, rounding) : over(item.taxableValue, most[at].taxableValue, rounding);
      return value || over(item.cessAmount, most[at].cessAmount, cessRounding);
    });
    if (exceeds) {
      throw new BadRequestException('This return comes to more than is still left of the bill after its credit notes and returns. Cancel it and make it again.');
    }
  }

  /** An order billed in parts can be returned against the order alone: all its returns together stay within it. */
  private async assertWithinOrder(db: Prisma.TransactionClient, salesOrderId: string, request: ReturnRequest, opts: CheckOptions) {
    const counted = this.countedReturns(opts);
    const byOrderAlone = await db.customerReturnItem.count({ where: { header: { ...counted, salesOrderId, invoiceId: null } } });
    if (!byOrderAlone) return;
    const [sold, returned] = await Promise.all([
      db.salesOrderItem.findMany({ where: { soHeaderId: salesOrderId }, select: { productId: true, quantity: true } }),
      db.customerReturnItem.groupBy({ by: ['productId'], where: { header: { ...counted, salesOrderId } }, _sum: { quantity: true } }),
    ]);
    for (const productId of new Set(request.items.map((item) => item.productId))) {
      const total = (rows: Array<{ productId: string; quantity: Prisma.Decimal.Value }>) =>
        rows.filter((row) => row.productId === productId).reduce((sum, row) => sum.add(row.quantity), new Prisma.Decimal(0));
      const left = total(sold)
        .sub(returned.find((row) => row.productId === productId)?._sum.quantity ?? 0);
      if (total(request.items).gt(left)) {
        throw new BadRequestException(`Return quantity exceeds what can still be returned (${Prisma.Decimal.max(left, 0).toString()} left)`);
      }
    }
  }

  /** Against a sales order with no bill named: each product within what the order sold and has not had back. */
  private async workOutOrderReturn(
    db: Prisma.TransactionClient,
    shopId: string,
    request: ReturnRequest,
    salesOrderId: string,
    opts: CheckOptions,
  ): Promise<WorkedReturn> {
    if (opts.lock) await db.$queryRaw`SELECT id FROM sales_order_header WHERE id = ${salesOrderId}::uuid FOR UPDATE`;
    const so = await db.salesOrderHeader.findUnique({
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
    if (!so || so.shopId !== shopId || so.customerId !== request.customerId) {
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
    const priorReturns = await db.customerReturnItem.groupBy({
      by: ['productId'],
      where: {
        header: { salesOrderId, ...this.countedReturns(opts) },
      },
      _sum: { quantity: true },
    });
    const returned = new Map(priorReturns.map((r) => [r.productId, r._sum.quantity ?? new Prisma.Decimal(0)]));

    const requested = new Map<string, Prisma.Decimal>();
    const asked = request.items.map((item) => {
      const line = sold.get(item.productId);
      if (!line) {
        throw new BadRequestException(`Product ${item.productId} was not sold on this order`);
      }
      const price = priceOf(item);
      if (price.gt(line.maxPrice)) {
        throw new BadRequestException(
          `Return price cannot exceed the net price the product was sold at (${line.maxPrice.toString()} ${so.pricesIncludeTax ? 'including' : 'before'} GST)`,
        );
      }
      requested.set(item.productId, (requested.get(item.productId) ?? new Prisma.Decimal(0)).add(asMoney(item.quantity)));
      return { item, price, uom: item.uom ?? 'UNIT', billLineNo: null, rates: line };
    });
    for (const [productId, qty] of requested) {
      const line = sold.get(productId)!;
      const remaining = line.qty.sub(returned.get(productId) ?? 0);
      if (qty.gt(remaining)) {
        throw new BadRequestException(
          `Return quantity exceeds what can still be returned (${remaining.toString()} left)`,
        );
      }
    }
    const price = (lines: PricedLine[]) => priceReturn(lines, so.gstSupplyType, so.pricesIncludeTax);
    const priced = price(asked);
    const byProduct = new Map([...requested.keys()].map((productId) => [productId, price(asked.filter((line) => line.item.productId === productId)).totals]));
    await this.assertWithinBilled(db, salesOrderId, priced.totals, byProduct, so.pricesIncludeTax, opts);
    return { salesOrderId, bill: null, ...priced };
  }

  /**
   * A return that names only the order is priced from the order, which knows nothing of the credit notes given on its
   * bills. Where there are any, the notes, the returns already posted and this one stay within what was billed: for each
   * product a note names, so that the rest of the bills makes no room for it, and over all of them.
   */
  private async assertWithinBilled(
    db: Prisma.TransactionClient,
    salesOrderId: string,
    asked: ReturnTotals,
    byProduct: Map<string, ReturnTotals>,
    pricesIncludeTax: boolean,
    opts: CheckOptions,
  ) {
    const invoices = await db.invoiceHeader.findMany({
      where: { salesOrderId, status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.VOID] } },
      select: { id: true },
    });
    const bills: ReturnBill[] = [];
    for (const { id } of invoices) {
      const bill = await this.billing.billForReturn(db, id);
      if (bill) bills.push(bill);
    }
    const notes = bills.flatMap((bill) => bill.credited);
    if (!notes.length) return;
    const returned = await db.customerReturnItem.findMany({
      where: { header: { salesOrderId, ...this.countedReturns({ ...opts, postedOnly: true }) } },
      select: { productId: true, taxableValue: true, lineValue: true, cessAmount: true },
    });
    const total = <T>(rows: T[], pick: (row: T) => Prisma.Decimal.Value | null | undefined) =>
      rows.reduce((sum, row) => sum.add(pick(row) ?? 0), new Prisma.Decimal(0));
    const lines = bills.flatMap((bill) => bill.lines);
    const rounding = roundingOf(returned.length);
    const named = [...byProduct].filter(([productId]) => notes.some((note) => note.productId === productId));
    const checks: Array<[string | null, ReturnTotals]> = [...named, [null, asked]];
    for (const [productId, wanted] of checks) {
      const its = (row: { productId: string | null }) => productId === null || row.productId === productId;
      const value = total(lines.filter(its), (line) => roundMoney(new Prisma.Decimal(line.netUnitPrice).mul(line.quantity)))
        .sub(total(notes.filter(its), (note) => note.value))
        .sub(total(returned.filter(its), (row) => (pricesIncludeTax ? row.lineValue : row.taxableValue)));
      const cess = total(lines.filter(its), (line) => line.cessAmount)
        .sub(total(notes.filter(its), (note) => note.cessAmount))
        .sub(total(returned.filter(its), (row) => row.cessAmount));
      const over = (pricesIncludeTax ? wanted.totalValue : wanted.taxableValue).sub(value).gt(PAISA.add(rounding));
      // With tax in the price, a return's cess is what two roundings leave, so it can be twice as far out.
      if (over || wanted.cessAmount.sub(cess).gt(PAISA.add(rounding.mul(pricesIncludeTax ? 2 : 1)))) {
        throw new BadRequestException(
          `This return comes to more than is left of the order’s bills after their credit notes (${Prisma.Decimal.max(value, 0).toFixed(2)} ${pricesIncludeTax ? 'including' : 'before'} GST). Name the invoice the goods were sold on.`,
        );
      }
    }
  }

  /** With a key, a send again gives back the return the first one made. */
  async createCustomerReturn(user: RequestUser, dto: CreateCustomerReturnDto, idempotencyKey?: string) {
    const slot = saveSlot('customer-return', user, idempotencyKey);
    return replayOr(() => this.customerReturnMadeBefore(user, slot), () => this.createNewCustomerReturn(user, dto, slot));
  }

  private async customerReturnMadeBefore(user: RequestUser, slot: SaveSlot | undefined) {
    if (!slot) return null;
    const made = await this.prisma.$transaction(async (tx) => {
      const id = await savedId(tx, slot);
      return id ? tx.customerReturn.findUnique({ where: { id }, include: { items: true } }) : null;
    });
    if (made) assertShopScope(user, made.shopId);
    return made;
  }

  private returnShop(user: RequestUser, dto: CreateCustomerReturnDto) {
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    assertShopScope(user, shopId);
    return shopId;
  }

  private async createNewCustomerReturn(user: RequestUser, dto: CreateCustomerReturnDto, slot: SaveSlot | undefined) {
    const shopId = this.returnShop(user, dto);

    // Undated: today in the shop's own calendar, numbered by the moment itself.
    const now = new Date();
    const returnDate = dto.returnDate ? new Date(dto.returnDate) : await shopToday(this.prisma, shopId, now);
    assertNotFuture(returnDate);

    return this.prisma.$transaction(async (tx) => {
      const held = await holdSave(tx, slot);
      if (held) return tx.customerReturn.findUniqueOrThrow({ where: { id: held }, include: { items: true } });
      // Checked and saved in one transaction, holding the bill: two returns sent at once cannot both take the same goods.
      const { salesOrderId, items, totals } = await this.workOutReturn(tx, user, shopId, dto, { lock: true });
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
          totalValue: totals.totalValue,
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
      await rememberSave(tx, slot, created.id);
      return created;
    });
  }

  /**
   * What a return would come to, without saving it: its tax, how much of it settles the bill, how much can then be
   * handed back in money, and why it would be refused when it would.
   */
  async previewCustomerReturn(user: RequestUser, dto: CreateCustomerReturnDto) {
    const shopId = this.returnShop(user, dto);
    const noGstReversed = !dto.invoiceId && !dto.salesOrderId;
    let worked: WorkedReturn;
    try {
      worked = await this.workOutReturn(this.db, user, shopId, dto);
    } catch (error) {
      if (!(error instanceof BadRequestException) && !(error instanceof ForbiddenException)) throw error;
      return { refusal: error.message, noGstReversed, lines: [], taxableValue: null, cgstAmount: null, sgstAmount: null, igstAmount: null, cessAmount: null, totalValue: null, settlesBill: null, canBeHandedBack: null };
    }
    const { bill, salesOrderId, items, totals } = worked;
    // A credit note settles the bill the return names first; what is over stays as credit, or is handed back.
    const settlesBill = bill ? Prisma.Decimal.min(totals.totalValue, bill.openBalance) : new Prisma.Decimal(0);
    const money = salesOrderId || bill ? await this.saleMoney(this.db, { invoiceId: dto.invoiceId, salesOrderId }) : null;
    return {
      refusal: null,
      noGstReversed,
      lines: items.map(({ productId, billLineNo, quantity, uom, unitPrice, taxableValue, cgstAmount, sgstAmount, igstAmount, cessAmount, lineValue }) => ({
        productId, billLineNo: billLineNo ?? null, quantity, uom, unitPrice, taxableValue, cgstAmount, sgstAmount, igstAmount, cessAmount, lineValue,
      })),
      ...totals,
      settlesBill,
      // What is still owed on the order's bills comes off first when the return names no bill.
      canBeHandedBack: money ? Prisma.Decimal.min(Prisma.Decimal.max(totals.totalValue.sub(bill ? settlesBill : money.open), 0), money.left) : new Prisma.Decimal(0),
    };
  }

  /** A bill's lines as a return sees them: what was sold, what already came back and what still can. */
  async returnableBill(user: RequestUser, invoiceId: string) {
    const bill = await this.billing.billForReturn(this.db, invoiceId);
    if (!bill) throw new NotFoundException('Invoice not found');
    assertShopScope(user, bill.shopId);
    const availability = billAvailability(bill, await this.earlierBillReturns(this.db, bill, {}));
    const products = await this.prisma.product.findMany({
      where: { id: { in: availability.map(({ line }) => line.productId as string) } },
      select: { id: true, productCode: true },
    });
    const codes = new Map(products.map((product) => [product.id, product.productCode]));
    const money = await this.saleMoney(this.db, { invoiceId });
    return {
      invoiceId: bill.id,
      invoiceNumber: bill.invoiceNumber,
      invoiceDate: bill.invoiceDate,
      shopId: bill.shopId,
      customerId: bill.customerId,
      salesOrderId: bill.salesOrderId,
      refusal: bill.refusal,
      pricesIncludeTax: bill.pricesIncludeTax,
      totalValue: bill.totalValue,
      paidValue: bill.paidValue,
      openBalance: bill.openBalance,
      refunded: money.refunded,
      lines: availability.map(({ line, returned, remaining }) => ({
        billLineNo: line.lineNo,
        productId: line.productId,
        productCode: line.isService ? null : (codes.get(line.productId as string) ?? null),
        description: line.description,
        uom: line.uom,
        isService: line.isService,
        sold: line.quantity,
        returned,
        remaining,
        netUnitPrice: roundMoney(new Prisma.Decimal(line.netUnitPrice)),
        cgstRate: line.cgstRate,
        sgstRate: line.sgstRate,
        igstRate: line.igstRate,
        cessRate: line.cessRate,
        cessPerUnit: line.cessPerUnit,
      })),
    };
  }

  async getCustomerReturn(user: RequestUser, id: string) {
    const ret = await this.prisma.customerReturn.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, customerName: true, customerCode: true } },
        invoice: { select: { id: true, invoiceNumber: true } },
        salesOrder: { select: { id: true, soNumber: true } },
        items: { include: { product: { select: { id: true, productCode: true, description: true } } } },
        creditNote: { select: { id: true, creditNumber: true, amount: true, appliedAmt: true, status: true } },
        refunds: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!ret) throw new NotFoundException('Customer return not found');
    assertShopScope(user, ret.shopId);
    const handedBack = ret.refunds.reduce((sum, refund) => sum.add(refund.amount), new Prisma.Decimal(0));
    return {
      ...ret,
      noGstReversed: !ret.invoiceId && !ret.salesOrderId,
      handedBack,
      // The note's used credit is what was set against bills and what was handed back.
      setAgainstBills: ret.creditNote ? new Prisma.Decimal(ret.creditNote.appliedAmt).sub(handedBack) : new Prisma.Decimal(0),
      canHandBack: await this.refundable(this.db, ret, ret.creditNote),
    };
  }

  /** Only a draft: nothing has moved for it yet. */
  async cancelCustomerReturn(user: RequestUser, id: string) {
    const ret = await this.prisma.customerReturn.findUnique({ where: { id }, include: { items: true } });
    if (!ret) throw new NotFoundException('Customer return not found');
    assertShopScope(user, ret.shopId);
    if (ret.status === ReturnStatus.CANCELLED) return ret;
    if (ret.status !== ReturnStatus.DRAFT) throw new BadRequestException('Only a draft return can be cancelled');
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.customerReturn.updateMany({
        where: { id, status: ReturnStatus.DRAFT },
        data: { status: ReturnStatus.CANCELLED, updatedById: user.id },
      });
      if (moved.count === 0) throw new ConflictException('Customer return state changed concurrently');
      await this.audit.logTenant(
        user,
        { action: AuditAction.UPDATE, entityType: 'CUSTOMER_RETURN', entityId: id, newValues: { status: ReturnStatus.CANCELLED } },
        tx,
      );
      return tx.customerReturn.findUniqueOrThrow({ where: { id }, include: { items: true } });
    });
  }

  /** The money paid on a sale, what of it was already handed back, what is still owed, and the bill to hand it back on. */
  private async saleMoney(db: Prisma.TransactionClient, sale: { invoiceId?: string | null; salesOrderId?: string | null }) {
    const bills = await db.invoiceHeader.findMany({
      where: sale.invoiceId ? { id: sale.invoiceId } : { salesOrderId: sale.salesOrderId!, status: { not: InvoiceStatus.VOID } },
      select: { id: true, status: true, totalValue: true, paidValue: true, creditedValue: true },
      orderBy: { createdAt: 'asc' },
    });
    const refunds = bills.length
      ? await db.customerRefund.aggregate({ where: { invoiceId: { in: bills.map((bill) => bill.id) } }, _sum: { amount: true } })
      : null;
    const paid = bills.reduce((sum, bill) => sum.add(bill.paidValue), new Prisma.Decimal(0));
    const refunded = new Prisma.Decimal(refunds?._sum.amount ?? 0);
    const issued = bills.filter((bill) => bill.status !== InvoiceStatus.DRAFT && bill.status !== InvoiceStatus.VOID);
    return {
      refunded,
      open: issued.reduce((sum, bill) => sum.add(invoiceOpenBalance(bill)), new Prisma.Decimal(0)),
      left: Prisma.Decimal.max(paid.sub(refunded), 0),
      invoiceId: bills.find((bill) => new Prisma.Decimal(bill.paidValue).gt(0))?.id ?? null,
    };
  }

  /**
   * How much of a return can be handed back now: its note's unused credit, within the money paid on the sale. A return
   * that names only its order set nothing against the order's bills, so what is still owed on them is kept back.
   */
  private async refundable(
    db: Prisma.TransactionClient,
    ret: { status: ReturnStatus; invoiceId: string | null; salesOrderId: string | null },
    note: { amount: Prisma.Decimal; appliedAmt: Prisma.Decimal } | null | undefined,
  ) {
    if (ret.status !== ReturnStatus.POSTED || !note || (!ret.invoiceId && !ret.salesOrderId)) return new Prisma.Decimal(0);
    const { left, open } = await this.saleMoney(db, ret);
    const unused = new Prisma.Decimal(note.amount).sub(note.appliedAmt).sub(ret.invoiceId ? 0 : open);
    return Prisma.Decimal.min(left, Prisma.Decimal.max(unused, 0));
  }

  /** The till whose drawer the cash came out of: the one named, else the only open one, else the person's own. */
  private async refundShift(db: Prisma.TransactionClient, user: RequestUser, shopId: string, posShiftId?: string) {
    if (posShiftId) {
      const named = await db.posShift.findFirst({ where: { id: posShiftId, shopId, status: PosShiftStatus.OPEN }, select: { id: true } });
      if (!named) throw new BadRequestException('That till shift is not open at this shop');
      return named.id;
    }
    const open = await db.posShift.findMany({ where: { shopId, status: PosShiftStatus.OPEN }, select: { id: true, openedById: true } });
    if (open.length <= 1) return open[0]?.id ?? null;
    const own = open.filter((shift) => shift.openedById === user.id);
    if (own.length === 1) return own[0].id;
    throw new BadRequestException('More than one till is open: say which one the money came from (posShiftId)');
  }

  /**
   * Money handed back for a posted return, out of its credit note. It is recorded with the till shift open now (never
   * the sale's), and the day closing counts the cash. With a key, a send again gives back the first one.
   */
  async refundCustomerReturn(user: RequestUser, id: string, dto: CreateCustomerRefundDto, idempotencyKey?: string) {
    const slot = saveSlot('customer-refund', user, idempotencyKey);
    return replayOr(() => this.refundMadeBefore(user, slot), () => this.createRefund(user, id, dto, slot));
  }

  private async refundMadeBefore(user: RequestUser, slot: SaveSlot | undefined) {
    if (!slot) return null;
    const made = await this.prisma.$transaction(async (tx) => {
      const refundId = await savedId(tx, slot);
      return refundId ? tx.customerRefund.findUnique({ where: { id: refundId } }) : null;
    });
    if (made) assertShopScope(user, made.shopId);
    return made;
  }

  private async createRefund(user: RequestUser, id: string, dto: CreateCustomerRefundDto, slot: SaveSlot | undefined) {
    const companyId = requireCompanyId(user);
    const ret = await this.prisma.customerReturn.findUnique({ where: { id }, include: { creditNote: { select: { id: true } } } });
    if (!ret) throw new NotFoundException('Customer return not found');
    assertShopScope(user, ret.shopId);
    const creditNoteId = ret.creditNote?.id;
    if (ret.status !== ReturnStatus.POSTED || !creditNoteId) {
      throw new BadRequestException('Post the return first: money is handed back out of its credit note');
    }
    if (!ret.invoiceId && !ret.salesOrderId) {
      throw new BadRequestException('A return without a bill cannot be paid back: it stays as credit');
    }
    const amount = roundMoney(new Prisma.Decimal(dto.amount));
    if (amount.lte(0)) throw new BadRequestException('amount must be more than zero');
    const method = methodKey(dto.method ?? 'CASH');

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const held = await holdSave(tx, slot);
      if (held) return tx.customerRefund.findUniqueOrThrow({ where: { id: held } });
      if (ret.invoiceId) await this.billing.billForReturn(tx, ret.invoiceId, { lock: true });
      else await tx.$queryRaw`SELECT id FROM sales_order_header WHERE id = ${ret.salesOrderId}::uuid FOR UPDATE`;
      const money = await this.saleMoney(tx, ret);
      const note = await tx.creditNote.findUniqueOrThrow({ where: { id: creditNoteId }, select: { amount: true, appliedAmt: true } });
      const most = await this.refundable(tx, ret, note);
      if (!money.invoiceId || most.lte(0)) {
        throw new BadRequestException('Nothing can be handed back: the bill was not paid, the credit has been used, or as much is still owed on the order');
      }
      if (amount.gt(most)) throw new BadRequestException(`At most ${most.toFixed(2)} can be handed back`);
      // Only cash comes out of a drawer, so only cash is counted with a till shift.
      const cash = (await this.billing.cashPaymentMethods(tx, companyId)).has(method);
      const posShiftId = cash ? await this.refundShift(tx, user, ret.shopId, dto.posShiftId) : null;
      const refund = await this.billing.recordCustomerRefund(tx, {
        companyId,
        shopId: ret.shopId,
        userId: user.id,
        customerId: ret.customerId,
        returnId: ret.id,
        returnNumber: ret.returnNumber,
        creditNoteId,
        invoiceId: ret.invoiceId ?? money.invoiceId,
        amount,
        method,
        refundDate: await shopToday(tx, ret.shopId),
        posShiftId,
      });
      await this.audit.logTenant(
        user,
        { action: AuditAction.UPDATE, entityType: 'CUSTOMER_RETURN', entityId: ret.id, newValues: { handedBack: amount.toString(), method } },
        tx,
      );
      await rememberSave(tx, slot, refund.id);
      return refund;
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

  /**
   * How much of each line goes back into stock. A till service never does; a bill made with no order and no delivery
   * note never took goods out; and an order's goods come back only as far as they were shipped.
   */
  private async stockBack(
    tx: Prisma.TransactionClient,
    ret: { id: string; salesOrderId: string | null; items: Array<{ id: string; productId: string; quantity: Prisma.Decimal }> },
    bill: ReturnBill | null,
  ) {
    const back = new Map(ret.items.map((item) => [item.id, new Prisma.Decimal(item.quantity)]));
    if (bill && !bill.salesOrderId && !bill.deliveryNoteId) {
      for (const item of ret.items) back.set(item.id, new Prisma.Decimal(0));
      return back;
    }
    const salesOrderId = ret.salesOrderId;
    if (!salesOrderId) return back;
    const productId = { in: [...new Set(ret.items.map((item) => item.productId))] };
    const [sold, earlier] = await Promise.all([
      tx.salesOrderItem.findMany({ where: { soHeaderId: salesOrderId, productId }, select: { productId: true, shippedQty: true, product: { select: { description: true } } } }),
      tx.customerReturnItem.findMany({ where: { productId, header: { salesOrderId, status: ReturnStatus.POSTED, id: { not: ret.id } } }, select: { productId: true, quantity: true, stockedQuantity: true } }),
    ]);
    const left = new Map<string, Prisma.Decimal>();
    for (const line of sold) {
      if (line.product.description === POS_SERVICE_PLACEHOLDER) continue;
      left.set(line.productId, (left.get(line.productId) ?? new Prisma.Decimal(0)).add(line.shippedQty));
    }
    for (const line of earlier) {
      left.set(line.productId, (left.get(line.productId) ?? new Prisma.Decimal(0)).sub(line.stockedQuantity ?? line.quantity));
    }
    for (const item of ret.items) {
      const available = Prisma.Decimal.max(left.get(item.productId) ?? 0, 0);
      const stocked = Prisma.Decimal.min(item.quantity, available);
      back.set(item.id, stocked);
      left.set(item.productId, available.sub(stocked));
    }
    return back;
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
      // Checked again, holding the bill: what was left when the draft was made may since have been returned or credited.
      const { bill, most, rounding } = await this.workOutReturn(tx, user, ret.shopId, requestOf(ret), { lock: true, excludeReturnId: ret.id, postedOnly: true });
      if (bill && most && rounding) this.assertStillWithinBill(ret.items, most, rounding, bill.pricesIncludeTax);
      const back = await this.stockBack(tx, ret, bill);

      let returnedValue = new Prisma.Decimal(0);
      let writtenOffValue = new Prisma.Decimal(0);
      // The costs by product, so the books can split the stock account by category.
      const returnedByProduct = new Map<string, Prisma.Decimal>();
      const writtenOffByProduct = new Map<string, Prisma.Decimal>();
      // B3.7c: a serialised product's units come back by serial: sellable ones into stock, damaged ones scrapped.
      const serialsCompany = await this.serialsCompany(tx, ret.shopId);
      for (const line of ret.items) {
        const stocked = back.get(line.id)!;
        // Less than returned when some of it never left stock: a service, or an order not shipped yet.
        if (stocked.lt(line.quantity)) await tx.customerReturnItem.update({ where: { id: line.id }, data: { stockedQuantity: stocked } });
        if (stocked.lte(0)) continue;
        if (serialsCompany) {
          const damaged = line.condition === ReturnCondition.DAMAGED;
          await this.serials!.move(tx, {
            companyId: serialsCompany,
            productId: line.productId,
            quantity: stocked,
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
        const inflow = await this.valuation.postInflow(tx, {
          type: TransactionType.GOODS_RECEIPT,
          ref: ret.returnNumber,
          date: ret.returnDate,
          shopId: ret.shopId,
          productId: line.productId,
          qty: stocked,
          unitCost,
          method,
          remarks: 'Customer return',
          sourceType: 'CUSTOMER_RETURN',
          sourceId: ret.id,
          sourceLineId: line.id,
          idempotencyKey: `cust-ret:${ret.id}:${line.id}`,
          userId: user.id,
        });
        returnedValue = returnedValue.add(inflow.movement.value ?? 0);
        returnedByProduct.set(line.productId, (returnedByProduct.get(line.productId) ?? new Prisma.Decimal(0)).add(inflow.movement.value ?? 0));
        if (line.condition === ReturnCondition.DAMAGED) {
          const writtenOff = await this.writeOffDamagedReturnLine(tx, ret, { ...line, quantity: stocked }, method, user.id);
          writtenOffValue = writtenOffValue.add(writtenOff.value);
          writtenOffByProduct.set(line.productId, (writtenOffByProduct.get(line.productId) ?? new Prisma.Decimal(0)).add(writtenOff.value));
        }
      }
      // Tell the books the stock came back at cost, and how much of it was written off as damaged.
      await this.ledger.onCustomerReturnReceived(tx, {
        shopId: ret.shopId,
        userId: user.id,
        returnId: ret.id,
        returnNumber: ret.returnNumber,
        returnDate: ret.returnDate,
        returnedValue,
        returnedByCategory: await stockValuesByCategory(tx, [...returnedByProduct].map(([productId, value]) => ({ productId, value }))),
        writtenOffValue,
        writtenOffByCategory: await stockValuesByCategory(tx, [...writtenOffByProduct].map(([productId, value]) => ({ productId, value }))),
      });

      const creditNumber = await this.numbers.nextConfiguredNumber(tx, {
        shopId: ret.shopId,
        docType: 'CN',
        date: ret.returnDate,
      });
      // The credit note is the books' to create (on the sale's own tax accounts, with its voucher and e-invoice
      // request, settling the return's invoice first, RET-05); the return says what came back and its number.
      await this.billing.issueCreditNoteForReturn(tx, {
        shopId: ret.shopId,
        userId: user.id,
        customerId: ret.customerId,
        returnId: ret.id,
        returnNumber: ret.returnNumber,
        returnDate: ret.returnDate,
        invoiceId: ret.invoiceId,
        salesOrderId: ret.salesOrderId,
        creditNumber,
        amount: ret.totalValue,
        items: ret.items,
      });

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
      const applied = await this.billing.applyCreditNoteToInvoice(tx, {
        creditNoteId,
        invoiceId: dto.invoiceId,
        userId: user.id,
        amount: dto.amount === undefined ? undefined : roundMoney(new Prisma.Decimal(dto.amount)),
      });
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
    const priced = await this.billing.supplierReturnAmounts(tx, {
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
    const supplierEmail = documentRecipient(
      ret.supplier?.email,
      options,
      `Supplier "${ret.supplierName}" must have an email address before sending a return notice.`,
    );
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
    // The cost by product, so the books can split the stock account by category.
    const stockByProduct = new Map<string, Prisma.Decimal>();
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
      stockByProduct.set(line.productId, (stockByProduct.get(line.productId) ?? new Prisma.Decimal(0)).add(out.movement.value ?? 0));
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
    const debit = await this.billing.applyDebitToSupplierBill(tx, {
      shopId: ret.shopId,
      supplierId: ret.supplierId,
      goodsReceiptId: ret.goodsReceiptId,
      purchaseOrderId: ret.purchaseOrderId,
      totalValue: priced.totals.totalValue,
      userId,
    });
    // What was set off, and the bill it went against, are recorded on the return as its debit note.
    if (debit.supplierBillId) await tx.supplierReturn.update({ where: { id: ret.id }, data: { debitedAmount: debit.applied, supplierBillId: debit.supplierBillId } });

    // Tell the books what went back and what the supplier owes for it. The bill's tax template is the one whose
    // accounts take the tax given up.
    await this.ledger.onSupplierReturnShipped(tx, {
      shopId: ret.shopId,
      userId,
      returnId: ret.id,
      returnNumber: ret.returnNumber,
      returnDate: ret.returnDate,
      supplierId: ret.supplierId,
      supplierName: ret.supplierName,
      stockValue,
      stockByCategory: await stockValuesByCategory(tx, [...stockByProduct].map(([productId, value]) => ({ productId, value }))),
      pricing: { ...priced.totals, items: priced.rows },
      taxTemplateId: priced.taxTemplateId,
    });
    await this.lowStock?.announce(tx, { shopId: ret.shopId, userId, document: { type: 'SUPPLIER_RETURN', number: ret.returnNumber }, left: ret.items });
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

  async listCustomerReturns(user: RequestUser, query: PageQuery & { shop_id?: string; search?: string } = {}) {
    if (query.shop_id) assertShopScope(user, query.shop_id);
    const search = searchTerm(query.search);
    const { paged, args, answer } = pageOrWhole(query, 200);
    const returns = await this.prisma.customerReturn.findMany({
      where: {
        shop: shopListWhere(user),
        ...(query.shop_id ? { shopId: query.shop_id } : {}),
        ...(search
          ? {
              OR: [
                { returnNumber: { contains: search, mode: 'insensitive' as const } },
                { customer: { customerName: { contains: search, mode: 'insensitive' as const } } },
                { invoice: { invoiceNumber: { contains: search, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: paged ? [{ returnDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] : [{ createdAt: 'desc' }],
      ...args,
      include: { customer: true },
    });
    return answer(returns.map((ret) => ({ ...ret, noGstReversed: !ret.invoiceId && !ret.salesOrderId })));
  }

  async listSupplierReturns(user: RequestUser, query: PageQuery & { shop_id?: string; search?: string } = {}) {
    if (query.shop_id) assertShopScope(user, query.shop_id);
    const search = searchTerm(query.search);
    const { paged, args, answer } = pageOrWhole(query, 200);
    const returns = await this.prisma.supplierReturn.findMany({
      where: {
        shop: shopListWhere(user),
        ...(query.shop_id ? { shopId: query.shop_id } : {}),
        ...(search
          ? {
              OR: [
                { returnNumber: { contains: search, mode: 'insensitive' as const } },
                { supplierName: { contains: search, mode: 'insensitive' as const } },
                { goodsReceipt: { grNumber: { contains: search, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: paged ? [{ returnDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] : [{ createdAt: 'desc' }],
      ...args,
      include: supplierReturnInclude,
    });
    return answer(returns);
  }
}
