import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { ResolvedConfig } from '@/common/config/config-resolver.service';
import { fieldPolicy, redactHidden } from '@/common/config/module-fields';
import { openPayables, openReceivables } from '@/common/finance/open-documents';
import type { RequestUser } from '@/common/types/request-user';
import { baseCurrencyFor, documentCurrency } from '@/common/utils/base-currency';
import { businessDate } from '@/common/utils/business-date';
import { accessibleShopIds, requireCompanyId } from '@/common/utils/shop-scope';
import { companyTimeZone } from '@/common/utils/tenant-today';
import { CustomersService } from '@/modules/customers/customers.service';
import { DeliveryNotesService } from '@/modules/dispatch/delivery-notes.service';
import { GoodsIssuesService } from '@/modules/goods-issues/goods-issues.service';
import { GoodsReceiptsService } from '@/modules/goods-receipts/goods-receipts.service';
import { InvoicesService } from '@/modules/invoices/invoices.service';
import { ProductsService } from '@/modules/products/products.service';
import { PurchaseOrdersService } from '@/modules/purchase-orders/purchase-orders.service';
import { SalesOrdersService } from '@/modules/sales-orders/sales-orders.service';
import { SalesQuotationsService } from '@/modules/sales-quotations/sales-quotations.service';
import { StockTransfersService } from '@/modules/stock-transfers/stock-transfers.service';
import { blindForCounter } from '@/modules/stocktake/stocktake-rules';
import { StocktakeService } from '@/modules/stocktake/stocktake.service';
import { SupplierBillsService } from '@/modules/supplier-bills/supplier-bills.service';
import { SuppliersService } from '@/modules/suppliers/suppliers.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RECORD_PAGES, type RecordKind } from '../../../assistant/page-context';
import type { LookedUpRecord } from '../../answer-records';
import {
  customerView, deliveryNoteView, goodsIssueView, goodsReceiptView, invoiceView, ownFieldsOf, productView, purchaseOrderView, quotationView, RecordLinks, salesOrderView, stockCountView,
  stockTransferView, supplierBillView, supplierView, type LastAsked, type RecordContext, type RecordView,
} from './record-views';

/** Who reads, and under which rules. */
export type RecordReading = {
  config: ResolvedConfig;
  /**
   * The person as the page of that kind knows them, so that a role which is smaller in one shop counts there; null when they may
   * not open that kind at all.
   */
  readerOf: (kind: RecordKind) => RequestUser | null;
  /** Payments are on for this company. */
  seesPayments: boolean;
  /** The person may see when customers were asked to pay, as on the page of payment requests. */
  seesRequests?: boolean;
};

export type OpenedRecord = { view: RecordView; records: LookedUpRecord[] };

/** What a record holds of its shop, its amounts and the company's own fields, as far as it has them. */
type Holds = { shopId?: string | null; currency?: string | null; fxRateUsed?: unknown; customFields?: unknown };

/**
 * Reads one record through the service of its own page, as that person, and gives it back as the model sees it
 * (record-views.ts). What the page's service does not say, such as the receipts of an order, is read here in the person's
 * shops. The page's rules about hidden fields and the company's own fields sit on its route, so they are applied here too.
 */
@Injectable()
export class RecordSourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly salesOrders: SalesOrdersService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly goodsReceipts: GoodsReceiptsService,
    private readonly supplierBills: SupplierBillsService,
    private readonly stocktakes: StocktakeService,
    private readonly quotations: SalesQuotationsService,
    private readonly deliveryNotes: DeliveryNotesService,
    private readonly goodsIssues: GoodsIssuesService,
    private readonly stockTransfers: StockTransfersService,
    private readonly customers: CustomersService,
    private readonly suppliers: SuppliersService,
    private readonly products: ProductsService,
  ) {}

  /** Throws what the page's service throws when the record is not there or not for this person. */
  async open(reader: RequestUser, kind: RecordKind, id: string, reading: RecordReading): Promise<OpenedRecord> {
    const shown = <T>(record: T): T => redactHidden(RECORD_PAGES[kind].module, fieldPolicy(RECORD_PAGES[kind].module, reading.config), record);
    const seenAs = async (record: Holds, view: (context: RecordContext) => RecordView | Promise<RecordView>): Promise<OpenedRecord> => {
      const context = await this.contextOf(reader, kind, record, reading);
      const made = await view(context);
      const number = String(made.number ?? made.name);
      return { view: made, records: [{ kind, id: made.id, number, ...(typeof made.code === 'string' ? { code: made.code } : {}) }, ...context.links.records] };
    };

    switch (kind) {
      case 'invoice': {
        const invoice = shown(await this.invoices.get(reader, id));
        const products = await this.productsOf([...invoice.items, ...(invoice.billLines ?? [])].map((line) => line.productId));
        const lastAsked = reading.seesRequests ? await this.lastAsked({ invoiceId: invoice.id }) : undefined;
        return seenAs(invoice, (context) => invoiceView(invoice, context, { products, seesPayments: reading.seesPayments, lastAsked }));
      }
      case 'sales-order': {
        const order = shown(await this.salesOrders.get(reader, id));
        return seenAs(order, (context) => salesOrderView(order, context));
      }
      case 'purchase-order': {
        const order = shown(await this.purchaseOrders.get(reader, id));
        const { fxRateUsed, ...papers } = await this.papersOf(order.id, accessibleShopIds(reader));
        const products = await this.productsOf(order.items.map((item) => item.productId));
        return seenAs({ ...order, fxRateUsed }, (context) => purchaseOrderView(order, context, { products, papers }));
      }
      case 'goods-receipt': {
        const receipt = shown(await this.goodsReceipts.get(reader, id));
        return seenAs(receipt, (context) => goodsReceiptView(receipt, context));
      }
      case 'supplier-bill': {
        const bill = await this.supplierBills.get(reader, id);
        return seenAs(bill, (context) => supplierBillView(bill, context));
      }
      case 'stock-count': {
        const count = blindForCounter(reader.id, await this.stocktakes.detail(reader, id));
        return seenAs(count, (context) => stockCountView(count, context));
      }
      case 'sales-quotation': {
        const quote = await this.quotations.get(reader, id);
        return seenAs(quote, (context) => quotationView(quote, context));
      }
      case 'delivery-note': {
        const note = await this.deliveryNotes.get(reader, id);
        return seenAs(note, (context) => deliveryNoteView(note, context));
      }
      case 'goods-issue': {
        const issue = shown(await this.goodsIssues.get(reader, id));
        return seenAs(issue, (context) => goodsIssueView(issue, context));
      }
      case 'stock-transfer': {
        // It has two shops, and names both.
        const transfer = await this.stockTransfers.get(reader, id);
        return seenAs({}, () => stockTransferView(transfer));
      }
      case 'customer': {
        const customer = shown(await this.customers.get(reader, id));
        return seenAs(customer, async (context) => {
          const seller = reading.readerOf('invoice');
          const [open, lastAsked] = await Promise.all([
            seller && openReceivables(this.prisma, requireCompanyId(seller), { shopIds: accessibleShopIds(seller), partyId: customer.id }),
            seller && reading.seesRequests ? this.lastAsked({ invoice: { customerId: customer.id, shopId: { in: accessibleShopIds(seller) } } }) : undefined,
          ]);
          return customerView(customer, context, open, lastAsked);
        });
      }
      case 'supplier': {
        const supplier = shown(await this.suppliers.get(reader, id));
        // Its page is gone once it was deleted.
        if (supplier.deletedAt) throw new NotFoundException('Supplier not found');
        return seenAs({ customFields: supplier.customFields }, async (context) => {
          const payer = reading.readerOf('supplier-bill');
          return supplierView(supplier, context, payer && (await openPayables(this.prisma, requireCompanyId(payer), { shopIds: accessibleShopIds(payer), partyId: supplier.id })));
        });
      }
      case 'product': {
        const product = shown(await this.products.get(reader, id));
        const mine = new Set(accessibleShopIds(reader));
        const shops = await this.prisma.shop.findMany({ where: { id: { in: product.plants.map((plant) => plant.shopId).filter((shopId) => mine.has(shopId)) } }, select: { id: true, shopName: true }, orderBy: { shopName: 'asc' } });
        return seenAs({ customFields: product.customFields }, (context) => productView(product, context, new Map(shops.map((shop) => [shop.id, shop.shopName]))));
      }
    }
  }

  private async contextOf(reader: RequestUser, kind: RecordKind, record: Holds, { config, readerOf }: RecordReading): Promise<RecordContext> {
    const companyId = requireCompanyId(reader);
    const { shopId } = record;
    const [shop, currency, timeZone] = await Promise.all([
      shopId ? this.prisma.shop.findUnique({ where: { id: shopId }, select: { shopName: true } }) : null,
      shopId && record.currency ? documentCurrency(this.prisma, { shopId, currency: record.currency, fxRateUsed: record.fxRateUsed }) : baseCurrencyFor(this.prisma, companyId),
      companyTimeZone(this.prisma, companyId),
    ]);
    const mayOpen = (linked: RecordKind): boolean => {
      const asReader = readerOf(linked);
      return asReader !== null && (!shopId || linked === 'supplier' || accessibleShopIds(asReader).includes(shopId));
    };
    return {
      today: businessDate(new Date(), timeZone),
      timeZone,
      currency,
      shop: shop?.shopName ?? null,
      ownFields: ownFieldsOf(record.customFields, config.customFields[RECORD_PAGES[kind].module] ?? [], reader.role),
      links: new RecordLinks(mayOpen),
    };
  }

  /** When somebody was last asked by email to pay; null when never. */
  private lastAsked(where: Prisma.PaymentRequestWhereInput): Promise<LastAsked | null> {
    return this.prisma.paymentRequest.findFirst({ where, orderBy: { sentAt: 'desc' }, select: { sentAt: true, amount: true, invoice: { select: { invoiceNumber: true } } } });
  }

  /** The code, the name and the unit of products that a line names by id only. */
  private async productsOf(ids: ReadonlyArray<string | null>): Promise<Map<string, { productCode: string; description: string; uom: string }>> {
    const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
    if (!wanted.length) return new Map();
    const rows = await this.prisma.product.findMany({ where: { id: { in: wanted } }, select: { id: true, productCode: true, description: true, uom: true } });
    return new Map(rows.map(({ id, ...product }) => [id, product]));
  }

  /** The receipts and bills of an order, and the rate its amounts were changed at. */
  private async papersOf(orderId: string, shopIds: string[]) {
    const where = { shopId: { in: shopIds } };
    const { fxRateUsed, goodsReceipts, supplierBills } = await this.prisma.purchaseOrderHeader.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        fxRateUsed: true,
        goodsReceipts: { where, select: { id: true, grNumber: true, grDate: true, status: true }, orderBy: { grDate: 'asc' } },
        supplierBills: { where: { ...where, status: { not: 'VOID' } }, select: { id: true, billNumber: true, billDate: true, status: true, totalValue: true }, orderBy: { billDate: 'asc' } },
      },
    });
    return { fxRateUsed, receipts: goodsReceipts, bills: supplierBills };
  }
}
