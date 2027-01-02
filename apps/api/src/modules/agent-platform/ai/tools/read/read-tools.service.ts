import { Injectable, OnModuleInit, HttpException, Inject, Optional } from '@nestjs/common';
import { InvoiceStatus, PurchaseOrderStatus, SalesOrderStatus } from '@prisma/client';
import { leftToOrder, ON_THE_WAY_DAYS } from '@/common/purchasing/on-the-way';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { BarcodesService } from '@/modules/barcodes/barcodes.service';
import { CustomersService } from '@/modules/customers/customers.service';
import { InvoicesService } from '@/modules/invoices/invoices.service';
import { ProductsService } from '@/modules/products/products.service';
import { PurchaseOrdersService } from '@/modules/purchase-orders/purchase-orders.service';
import { ReportsService } from '@/modules/reports/reports.service';
import { SalesOrdersService } from '@/modules/sales-orders/sales-orders.service';
import { ShopsService } from '@/modules/shops/shops.service';
import { SuppliersService } from '@/modules/suppliers/suppliers.service';
import { rowsAre } from '../../answer-records';
import { ToolRegistry } from '../tool-registry';
import { accessibleShopIds, assertShopScope } from '@/common/utils/shop-scope';
import { ProductFinderService, productIdOf } from '../product-finder.service';

/** Pick only known keys, tolerating absent ones — keeps tool output compact. */
function pick(source: unknown, keys: string[]): Record<string, unknown> {
  const row = source as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (row?.[key] !== undefined && row[key] !== null) out[key] = row[key];
  }
  return out;
}

/** Of a row of the reorder report. Its `calculation` says the same once more, and with it ten products are longer than an answer to the model may be. */
const REORDER_KEYS = [
  'productId',
  'productCode',
  'name',
  'currentStock',
  'minStockLevel',
  'avgSalesPerDay',
  'daysRemaining',
  'urgency',
  'suggestedOrderQty',
  'onOrder',
  'requested',
  'lastRate',
];

const PRODUCT_RECORDS = rowsAre('product', 'description', 'productCode');

const PRODUCT_KEYS = [
  'id',
  'productCode',
  'code',
  'description',
  'category',
  'uom',
  'sellingPrice',
  'purchasePrice',
  'minStockLevel',
  'currentStock',
  'totalStock',
  'stockByShop',
];

function defaultShopId(user: RequestUser, requested?: unknown): string {
  const shopId = (typeof requested === 'string' && requested) || user.shopId || accessibleShopIds(user)[0];
  if (!shopId) throw new Error('No warehouse/shop is accessible for this account');
  // The model picks the store from what the user typed: check it here too, not only in the service.
  assertShopScope(user, shopId);
  return shopId;
}

function lastDaysRange(days: number): { date_from: string; date_to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  return { date_from: from.toISOString(), date_to: to.toISOString() };
}

/**
 * Registers the Phase 2 read-only tools. Every handler calls an existing ERP
 * service with the linked user's RequestUser, so shop-scope checks, tenant
 * isolation, and subscription gates run exactly as they do for the REST API.
 */
@Injectable()
export class ReadToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly products: ProductsService,
    private readonly barcodes: BarcodesService,
    private readonly shops: ShopsService,
    private readonly suppliers: SuppliersService,
    private readonly customers: CustomersService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly salesOrders: SalesOrdersService,
    private readonly invoices: InvoicesService,
    @Optional() @Inject(ProductFinderService) private readonly finder: ProductFinderService | null = null,
  ) {}

  /** Products by the words as they stand in a name or code; when none has them so, by what they mean (misspelt, turned round, a barcode). */
  private async lookUp(user: RequestUser, search: string, options: { shopId?: string; category?: string; limit: number }) {
    const query = { category: options.category, shop_id: options.shopId, limit: options.limit };
    const direct = await this.products.list(user, { ...query, search: search || undefined });
    if (direct.data.length || !search.trim() || !this.finder) return direct.data;
    const close = (await this.finder.open(user)).search(search, options.limit);
    // Read again by code, so the stock shown is the same the Products page shows. The search also finds names, brands and
    // barcodes with these letters: enough rows that the product itself is among them.
    const rows = await Promise.all(close.map(async (p) => (await this.products.list(user, { shop_id: options.shopId, search: p.productCode, limit: 50 })).data.find((row) => row.id === p.id)));
    return rows.filter((row): row is NonNullable<typeof row> => Boolean(row));
  }

  /** The name of the one store that an answer is for. Not for somebody who has only that one. */
  private async storeOf(user: RequestUser, shopId: string): Promise<{ store?: string }> {
    if (accessibleShopIds(user).length < 2) return {};
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId }, select: { shopName: true } });
    return shop ? { store: shop.shopName } : {};
  }

  onModuleInit(): void {
    this.registry.register({
      name: 'check_stock',
      description:
        'Find current stock for a product by (partial) name or product code. Returns matching products with stock per warehouse (stockByShop) and total.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Product name or code to search for' },
          shop_id: { type: 'string', description: 'Optional warehouse/shop id to filter' },
        },
        required: ['query'],
      },
      requiredPermission: 'product:read',
      featureFlag: 'stock',
      handler: async ({ user }, input) => {
        const rows = await this.lookUp(user, String(input.query ?? ''), { shopId: typeof input.shop_id === 'string' ? input.shop_id : undefined, limit: 10 });
        return rows.map((p) => pick(p, PRODUCT_KEYS));
      },
      records: PRODUCT_RECORDS,
    });

    this.registry.register({
      name: 'search_products',
      description:
        'Search the product catalog by free text and/or category. Returns up to `limit` products with prices and stock.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          category: { type: 'string' },
          shop_id: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
        },
      },
      requiredPermission: 'product:read',
      featureFlag: 'stock',
      handler: async ({ user }, input) => {
        const rows = await this.lookUp(user, typeof input.search === 'string' ? input.search : '', {
          category: typeof input.category === 'string' ? input.category : undefined,
          shopId: typeof input.shop_id === 'string' ? input.shop_id : undefined,
          limit: typeof input.limit === 'number' ? input.limit : 10,
        });
        return rows.map((p) => pick(p, PRODUCT_KEYS));
      },
      records: PRODUCT_RECORDS,
    });

    this.registry.register({
      name: 'product_details',
      description: 'Full details of one product: its id, or its name or code as the person wrote it.',
      inputSchema: {
        type: 'object',
        properties: { product_id: { type: 'string' } },
        required: ['product_id'],
      },
      requiredPermission: 'product:read',
      featureFlag: 'stock',
      handler: async ({ user }, input) => {
        const product = await this.products.get(user, (await productIdOf(this.finder, user, input.product_id)) ?? '');
        // As the other two count it: in every store of the person, and not in that of the request alone.
        return pick({ ...product, currentStock: product.totalStock }, [...PRODUCT_KEYS, 'hsnCode', 'gstRate', 'isActive', 'barcodes']);
      },
      records: PRODUCT_RECORDS,
    });

    this.registry.register({
      name: 'barcode_lookup',
      description: 'Look up a product by scanning/typing an exact barcode.',
      inputSchema: {
        type: 'object',
        properties: { barcode: { type: 'string' } },
        required: ['barcode'],
      },
      requiredPermission: 'product:read',
      featureFlag: 'stock',
      handler: ({ user }, input) => this.barcodes.lookup(user, String(input.barcode ?? '')),
    });

    this.registry.register({
      name: 'low_stock',
      description: 'List products at or below their minimum stock level, optionally per warehouse or category.',
      inputSchema: {
        type: 'object',
        properties: { shop_id: { type: 'string' }, category: { type: 'string' } },
      },
      requiredPermission: 'report:view',
      featureFlag: 'stock',
      handler: ({ user }, input) =>
        this.reports.lowStock(
          user,
          typeof input.shop_id === 'string' ? input.shop_id : undefined,
          typeof input.category === 'string' ? input.category : undefined,
        ),
    });

    this.registry.register({
      name: 'sales_overview',
      description:
        'Sales & operations overview for a date range. Pass date_from and date_to for the period asked (today: both today); without them it is the LAST 30 DAYS, never "today". Name the `period` of the result in your answer. Gives sales value/count, PO value/count, stock value, low-stock count, goods receipts, and how many customer invoices are overdue now.',
      inputSchema: {
        type: 'object',
        properties: {
          date_from: { type: 'string', description: 'ISO date, e.g. 2026-07-01' },
          date_to: { type: 'string' },
          shop_id: { type: 'string' },
        },
      },
      requiredPermission: 'report:view',
      featureFlag: 'sales',
      handler: async ({ user }, input) => {
        const shopId = typeof input.shop_id === 'string' ? input.shop_id : undefined;
        const overview = await this.reports.analyticsOverview(user, {
          shop_id: shopId,
          date_from: typeof input.date_from === 'string' ? input.date_from : undefined,
          date_to: typeof input.date_to === 'string' ? input.date_to : undefined,
        });
        // A plan or shop that does not allow the aging report still gets the rest.
        const overdueInvoiceCount = await this.reports.customerAging(user, { shop_id: shopId, show_overdue_only: true, limit: 1 }).then(
          (aging) => aging.summary.overdueInvoiceCount,
          (err: unknown) => {
            if (err instanceof HttpException) return undefined;
            throw err;
          },
        );
        // The dates the figures cover, first and in words, so 30 days are never passed off as today.
        const covered = overview.range ? { period: `${overview.range.from.slice(0, 10)} to ${overview.range.to.slice(0, 10)}` } : {};
        return { ...covered, ...overview, ...(overdueInvoiceCount === undefined ? {} : { overdueInvoiceCount }) };
      },
    });

    this.registry.register({
      name: 'top_selling',
      description:
        'Fastest-moving products of ONE store by issued quantity over the last `days` days (default 30): the store of `shop_id`, else the person\'s own. Name the `store` of the result in your answer when it gives one.',
      inputSchema: {
        type: 'object',
        properties: {
          shop_id: { type: 'string' },
          days: { type: 'integer', minimum: 1, maximum: 365 },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
      },
      requiredPermission: 'report:view',
      featureFlag: 'sales',
      handler: async ({ user }, input) => {
        const range = lastDaysRange(typeof input.days === 'number' ? input.days : 30);
        const shopId = defaultShopId(user, input.shop_id);
        const rows = (await this.reports.fastMoving(user, {
          shop_id: shopId,
          ...range,
          limit: typeof input.limit === 'number' ? input.limit : 10,
        })) as unknown[];
        return { ...(await this.storeOf(user, shopId)), products: rows.map((r) => pick(r, ['product_code', 'description', 'total_issued_qty', 'velocity'])) };
      },
    });

    this.registry.register({
      name: 'reorder_advice',
      description:
        'Reorder intelligence for ONE warehouse: urgency, days of stock left, and average daily sales per product. Use for "what should I reorder?". `leftToOrder` is how much to order now: what is on order already, on orders of the last ' + ON_THE_WAY_DAYS + ' days (`onOrder`, of it `onUnconfirmedOrder` on orders that are not confirmed yet) is taken off the `suggestedOrderQty`. When something is on order, say so. `requested` is asked for on a material request and not ordered yet; `lastSupplier` and `lastRate` are those of the last order. It is for the store of `shop_id`, else the person\'s own: name the `store` of the result in your answer when it gives one.',
      inputSchema: {
        type: 'object',
        properties: {
          shop_id: { type: 'string' },
          category: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
      },
      requiredPermission: 'report:view',
      featureFlag: 'purchase',
      handler: async ({ user }, input) => {
        const shopId = defaultShopId(user, input.shop_id);
        const advice = await this.reports.reorderIntelligence(user, {
          shop_id: shopId,
          category: typeof input.category === 'string' ? input.category : undefined,
          limit: typeof input.limit === 'number' ? input.limit : 10,
          with_orders: true,
        });
        // The report's totals of what to order have in them what is on order, so only the counts are given.
        const { totalProducts, urgent, warning, normal } = advice.summary;
        const summary = { totalProducts, urgent: urgent.count, warning: warning.count, normal: normal.count };
        const items = advice.items.map((item) => ({
          ...pick(item, REORDER_KEYS),
          leftToOrder: leftToOrder(item),
          ...(item.onDraftOrder ? { onUnconfirmedOrder: item.onDraftOrder } : {}),
          ...(item.lastSupplier ? { lastSupplier: item.lastSupplier.name } : {}),
        }));
        return { ...(await this.storeOf(user, shopId)), ...advice, summary, items };
      },
    });

    this.registry.register({
      name: 'warehouses',
      description: "List the company's warehouses/shops with their ids (use these ids as shop_id in other tools).",
      inputSchema: { type: 'object', properties: {} },
      requiredPermission: 'shop:read',
      featureFlag: 'stock',
      handler: async ({ user }) => {
        const result = await this.shops.list(user, {});
        return result.data.map((s) => pick(s, ['id', 'shopName', 'address', 'isActive']));
      },
    });

    this.registry.register({
      name: 'list_suppliers',
      description: 'List suppliers. Use when the user asks "who are my suppliers?", "show suppliers", "list vendors" etc. Optionally filter by name.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Optional name/code search' },
        },
      },
      requiredPermission: 'supplier:read',
      featureFlag: 'purchase',
      handler: async ({ user }, input) => {
        const result = await this.suppliers.list(user, { search: input.search as string | undefined, take: 20 });
        return result.data.map((s) => pick(s, ['id', 'supplierCode', 'supplierName', 'contactPerson', 'phone', 'email', 'isActive']));
      },
      records: rowsAre('supplier', 'supplierName', 'supplierCode'),
    });

    this.registry.register({
      name: 'list_customers',
      description: 'List customers. Use when the user asks "who are my customers?", "show customers" etc. Optionally filter by name.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Optional name/code search' },
        },
      },
      requiredPermission: 'shop:read',
      featureFlag: 'sales',
      handler: async ({ user }, input) => {
        const result = await this.customers.list(user, { search: input.search as string | undefined, take: 20 });
        return result.data.map((c) => pick(c, ['id', 'customerCode', 'customerName', 'phone', 'email', 'isActive']));
      },
      records: rowsAre('customer', 'customerName', 'customerCode'),
    });

    this.registry.register({
      name: 'list_purchase_orders',
      description: 'List recent purchase orders. Use when the user asks "show my POs", "recent purchase orders", "pending POs" etc.',
      inputSchema: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'Filter by status: DRAFT, CONFIRMED, CANCELLED' },
          take: { type: 'number', description: 'How many to return (default 10, max 20)' },
        },
      },
      requiredPermission: 'purchase_order:read',
      featureFlag: 'purchase',
      handler: async ({ user }, input) => {
        const take = Math.min(Number(input.take ?? 10), 20);
        const status = enumValue(input.status, Object.values(PurchaseOrderStatus));
        const result = await this.purchaseOrders.list(user, { take, ...(status ? { status } : {}) } as never);
        return result.data.map((po) =>
          pick(po, ['id', 'poNumber', 'status', 'supplier', 'totalValue', 'poDate']),
        );
      },
      records: rowsAre('purchase-order', 'poNumber'),
    });

    this.registry.register({
      name: 'list_sales_orders',
      description: 'List recent sales orders. Use when the user asks "show my SOs", "recent sales orders", "pending orders" etc.',
      inputSchema: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'Filter by status: DRAFT, CONFIRMED, FULFILLED, CLOSED, CANCELLED' },
          take: { type: 'number', description: 'How many to return (default 10, max 20)' },
        },
      },
      requiredPermission: 'shop:read',
      featureFlag: 'sales',
      handler: async ({ user }, input) => {
        const take = Math.min(Number(input.take ?? 10), 20);
        const status = enumValue(input.status, Object.values(SalesOrderStatus));
        const result = await this.salesOrders.list(user, { take, ...(status ? { status } : {}) } as never);
        return result.data.map((so) => ({
          ...pick(so, ['id', 'soNumber', 'status', 'totalValue', 'orderDate']),
          customerName: so.customer?.customerName ?? null,
        }));
      },
      records: rowsAre('sales-order', 'soNumber'),
    });

    this.registry.register({
      name: 'list_invoices',
      description: 'List recent invoices. Use when the user asks "show invoices", "recent invoices", "unpaid invoices" etc.',
      inputSchema: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'Filter by status: DRAFT, ISSUED, PARTIALLY_PAID, PAID, VOID' },
          take: { type: 'number', description: 'How many to return (default 10, max 20)' },
        },
      },
      requiredPermission: 'shop:read',
      featureFlag: 'sales',
      handler: async ({ user }, input) => {
        const take = Math.min(Number(input.take ?? 10), 20);
        const status = enumValue(input.status, Object.values(InvoiceStatus));
        const result = await this.invoices.list(user, { take, ...(status ? { status } : {}) } as never);
        return result.data.map((inv) => ({
          ...pick(inv, ['id', 'invoiceNumber', 'status', 'totalValue', 'paidValue', 'creditedValue', 'invoiceDate', 'dueDate']),
          customerName: inv.customer?.customerName ?? null,
        }));
      },
      records: rowsAre('invoice', 'invoiceNumber'),
    });

    this.registry.register({
      name: 'get_business_profile',
      description:
        'Get the current business/account context: company name, the user\'s own name and role, and their shops/warehouses. Use for "what is my company name?", "who am I?", "what shops do I have?", "tell me about my business" and similar account questions.',
      inputSchema: { type: 'object', properties: {} },
      featureFlag: 'stock',
      handler: async ({ user }) => {
        const [company, me, shops] = await Promise.all([
          user.companyId
            ? this.prisma.company.findUnique({
                where: { id: user.companyId },
                select: { companyName: true, companyCode: true, address: true },
              })
            : null,
          this.prisma.user.findUnique({
            where: { id: user.id },
            select: { name: true, email: true, role: { select: { name: true } } },
          }),
          this.prisma.shop.findMany({
            where: { id: { in: accessibleShopIds(user) } },
            select: { shopName: true, address: true, isActive: true },
          }),
        ]);
        return {
          companyName: company?.companyName ?? 'Unknown',
          companyCode: company?.companyCode ?? undefined,
          companyAddress: company?.address ?? undefined,
          yourName: me?.name ?? undefined,
          yourEmail: me?.email ?? undefined,
          yourRole: me?.role?.name ?? user.role,
          shops: shops.map((s) => pick(s, ['shopName', 'address', 'isActive'])),
        };
      },
    });
  }
}

/** The model's free-text status, if it names a real enum value (case-insensitive). */
function enumValue<T extends string>(raw: unknown, values: readonly T[]): T | undefined {
  if (typeof raw !== 'string') return undefined;
  const upper = raw.trim().toUpperCase();
  return values.find((v) => v === upper);
}
