import { Injectable, OnModuleInit } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { CustomersService } from '@/modules/customers/customers.service';
import { ProductsService } from '@/modules/products/products.service';
import { SalesOrdersService } from '@/modules/sales-orders/sales-orders.service';
import { ShopsService } from '@/modules/shops/shops.service';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { businessToday } from '../business-date';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { SubscriptionService } from '@/modules/billing/subscription.service';

const CREATE_SO = 'sales.create_so';
const CONFIRM_SO = 'sales.confirm_so';

type DraftLineInput = {
  product_id?: unknown;
  product_query?: unknown;
  quantity?: unknown;
  unit_price?: unknown;
};

type ResolvedLine = {
  productId: string;
  label: string;
  quantity: number;
  unitPrice: number;
};

type ConfirmableSo = { id: string; soNumber?: string; status?: string; totalValue?: unknown; customer?: { customerName?: string | null } | null; items?: Array<{ quantity: unknown; product?: { description?: string | null } | null }> };

type SoResult = { id?: string; soNumber?: string; totalValue?: unknown };

type ProductRow = {
  id: string;
  productCode?: string;
  description?: string;
  sellingPrice?: unknown;
};

type CustomerRow = {
  id: string;
  customerCode?: string;
  customerName?: string;
  shopId?: string | null;
};

function money(value: unknown): string {
  const num = Number(value ?? 0);
  return `₹${Number.isFinite(num) ? num.toLocaleString('en-IN') : String(value)}`;
}

/**
 * Phase 3 write tools for the sales domain. The tool NEVER creates the SO:
 * it validates + resolves the request into a service-layer payload, stores it
 * as an AgentTask draft, and the user's explicit "approve" executes it through
 * SalesOrdersService with an idempotency key (same guards as the REST API,
 * including subscription gate, shop scope, customer validation, and AuditLog).
 */
@Injectable()
export class SalesWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly products: ProductsService,
    private readonly customers: CustomersService,
    private readonly shops: ShopsService,
    private readonly salesOrders: SalesOrdersService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'create_sales_order',
      id: CREATE_SO,
      description:
        'Draft a sales order for the user to approve. This does NOT create the SO — it creates a pending draft; ' +
        'the user must reply "approve" before anything is created. Provide customer_id (preferred) or an exact ' +
        'customer_query (name or code). Each item needs product_query (the name or code as the person wrote it: the app finds the product, so never look it up first), or product_id when you already have it, plus quantity. unit_price is optional and defaults to the ' +
        "product's selling price. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.",
      inputSchema: {
        type: 'object',
        properties: {
          customer_id: { type: 'string', description: 'Customer id when already known' },
          customer_query: { type: 'string', description: 'Customer name or code, used when customer_id is unknown' },
          shop_id: { type: 'string', description: 'Warehouse/shop id (defaults to the user\'s shop)' },
          order_date: { type: 'string', description: 'Order date YYYY-MM-DD (defaults to today)' },
          expected_date: { type: 'string', description: 'Expected delivery date YYYY-MM-DD (may be in the future)' },
          remarks: { type: 'string' },
          items: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string' },
                product_query: { type: 'string', description: 'Product name or code, used when product_id is unknown' },
                quantity: { type: 'number', exclusiveMinimum: 0 },
                unit_price: { type: 'number', minimum: 0, description: 'Unit price in ₹' },
              },
              required: ['quantity'],
            },
          },
        },
        required: ['items'],
      },
      requiredPermission: 'shop:write',
      featureFlag: 'sales',
      requiredModule: 'sales',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftSalesOrder(ctx, input),
    });

    this.registry.register({
      name: 'confirm_sales_order',
      id: CONFIRM_SO,
      description:
        'Draft the confirmation of a DRAFT sales order for the user to approve. This does NOT confirm it: the user must reply "approve". ' +
        'Confirming makes the order firm, holds its stock when dispatch is switched on, and may send the customer a copy when order emails are on. ' +
        'Provide so_id or an exact so_number. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          so_id: { type: 'string', description: 'Sales order id, if known' },
          so_number: { type: 'string', description: 'Exact sales order number, e.g. SO-00042' },
        },
        required: [],
      },
      requiredPermission: 'shop:write',
      featureFlag: 'sales',
      requiredModule: 'sales',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draftConfirmSalesOrder(ctx, input),
    });

    this.executor.registerRunner({
      name: CREATE_SO,
      run: async (user, payload, task, step) => {
        await this.subscriptions.assertTrialDocumentCap(user.companyId, 'sales_orders');
        return this.salesOrders.create(user, {
          ...(payload as never as Parameters<SalesOrdersService['create']>[1]),
          // Deterministic per step: a re-run after a transient failure returns
          // the already-created SO instead of creating a duplicate.
          idempotencyKey: `agent-task:${task.id}:${step.order}`,
        });
      },
      verify: (result) => {
        const so = result as SoResult;
        if (!so?.id || !so?.soNumber) {
          throw new Error('SO creation returned an unexpected result shape');
        }
      },
      describe: (result) => {
        const so = result as SoResult;
        return `✅ Sales order *${so.soNumber}* created as a draft (total ${money(so.totalValue)}). You can confirm and fulfill it under Sales in the ERP.`;
      },
    });

    this.executor.registerRunner({
      name: CONFIRM_SO,
      run: async (user, payload) => this.salesOrders.confirm(user, String((payload as { salesOrderId?: unknown }).salesOrderId ?? '')),
      verify: (result) => {
        const so = result as { id?: string; status?: string };
        if (!so?.id || so.status !== 'CONFIRMED') throw new Error('Confirming the sales order returned an unexpected result');
      },
      describe: (result) => {
        const number = (result as { soNumber?: string }).soNumber;
        return number ? `✅ Sales order *${number}* confirmed.` : '✅ Sales order confirmed.';
      },
    });
  }

  /**
   * The draft of confirming a sales order that was saved as a draft: the order is read as this person, must still be a draft, and the
   * task keeps only its id. Approving it runs `SalesOrdersService.confirm` (the same call as the app's Confirm button).
   */
  async draftConfirmSalesOrder(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Confirming a sales order is only available in a chat conversation');
    let so: ConfirmableSo | undefined;
    if (typeof input.so_id === 'string' && input.so_id.trim()) {
      so = (await this.salesOrders.get(ctx.user, input.so_id.trim())) as unknown as ConfirmableSo;
    } else {
      const query = String(input.so_number ?? '').trim().toLowerCase();
      if (!query) throw new Error('so_id or so_number is required');
      const found = (await this.salesOrders.list(ctx.user, { status: 'DRAFT', take: 50 } as never)) as { data?: ConfirmableSo[] };
      so = (found.data ?? []).find((row) => row.soNumber?.toLowerCase() === query);
      if (!so) return { clarify: `No draft sales order is numbered "${input.so_number}". Ask the user for the exact number.` };
      so = (await this.salesOrders.get(ctx.user, so.id)) as unknown as ConfirmableSo;
    }
    if (!so?.id) throw new Error('Sales order could not be resolved');
    if (so.status !== 'DRAFT') return { clarify: `Sales order ${so.soNumber ?? so.id} is ${String(so.status).toLowerCase()}: only a draft can be confirmed.` };
    const items = so.items ?? [];
    if (items.length === 0) return { clarify: `Sales order ${so.soNumber ?? so.id} has no lines to confirm.` };

    const lines = items.map((i) => `- ${Number(i.quantity)} × ${i.product?.description ?? 'product'}`);
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: CONFIRM_SO,
      payload: { salesOrderId: so.id, soNumber: so.soNumber },
      summary: [
        `✔️ *Confirm sales order ${so.soNumber ?? ''}*`.trim(),
        `Customer: ${so.customer?.customerName ?? '—'}`,
        ...lines,
        `Total: ${money(so.totalValue)}`,
        '',
        'Confirming makes the order firm. It holds the stock for these lines when dispatch is on, and the customer may be sent a copy if order emails or WhatsApp are enabled.',
        'Reply *approve* to confirm it, or *cancel* to leave it as a draft.',
      ].join('\n'),
      steps: [CONFIRM_SO],
    });
    return { task_number: task.taskNumber, status: task.status, summary: task.summary, note: 'Draft created. The user must reply "approve" to confirm the order, or "cancel".' };
  }

  private async draftSalesOrder(
    ctx: AgentToolContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Sales drafting is only available in a chat conversation');
    }

    const shopId = this.resolveShopId(ctx.user, input.shop_id);
    const customer = await this.resolveCustomer(ctx.user, shopId, input);
    if ('clarify' in customer) return customer; // model asks the user to disambiguate

    const orderDate = this.resolveDate(input.order_date, 'order_date');
    const expectedDate =
      typeof input.expected_date === 'string' && input.expected_date.trim()
        ? this.resolveDate(input.expected_date, 'expected_date')
        : undefined;

    const rawItems = Array.isArray(input.items) ? (input.items as DraftLineInput[]) : [];
    if (rawItems.length === 0) throw new Error('At least one item is required');

    const lines: ResolvedLine[] = [];
    for (const raw of rawItems) {
      const resolved = await this.resolveLine(ctx.user, shopId, raw);
      if ('clarify' in resolved) return resolved; // model asks the user to disambiguate
      lines.push(resolved);
    }

    const total = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
    const shopName = await this.shopName(ctx.user, shopId);
    const payload = {
      shopId,
      customerId: customer.id,
      orderDate,
      ...(expectedDate ? { expectedDate } : {}),
      currency: 'INR',
      ...(typeof input.remarks === 'string' && input.remarks.trim()
        ? { remarks: input.remarks.trim() }
        : {}),
      items: lines.map(({ productId, quantity, unitPrice }) => ({ productId, quantity, unitPrice })),
    };

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: CREATE_SO,
      payload,
      summary: this.buildSummary({
        customerLabel: this.customerLabel(customer),
        shopName,
        orderDate,
        expectedDate,
        lines,
        total,
        remarks: payload.remarks,
      }),
      steps: [CREATE_SO],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to create the sales order, "cancel" to discard, or describe changes.',
    };
  }

  private buildSummary(draft: {
    customerLabel: string;
    shopName: string;
    orderDate: string;
    expectedDate?: string;
    lines: ResolvedLine[];
    total: number;
    remarks?: string;
  }): string {
    const lines = draft.lines.map(
      (l) => `- ${l.quantity} × ${l.label} @ ${money(l.unitPrice)} = ${money(l.quantity * l.unitPrice)}`,
    );
    return [
      `🧾 *Sales order draft*`,
      `Customer: ${draft.customerLabel}`,
      `Shop: ${draft.shopName}`,
      `Date: ${draft.orderDate}`,
      ...(draft.expectedDate ? [`Expected delivery: ${draft.expectedDate}`] : []),
      ...lines,
      `Total (before tax): ${money(draft.total)}`,
      ...(draft.remarks ? [`Remarks: ${draft.remarks}`] : []),
      '',
      'Reply *approve* to create this sales order, *cancel* to discard, or tell me what to change.',
    ].join('\n');
  }

  private async resolveCustomer(
    user: RequestUser,
    shopId: string,
    input: Record<string, unknown>,
  ): Promise<CustomerRow | { clarify: string; candidates?: unknown[] }> {
    if (typeof input.customer_id === 'string' && input.customer_id.trim()) {
      // SalesOrdersService.create re-validates that the customer belongs to the shop.
      return { id: input.customer_id.trim() };
    }
    const query = String(input.customer_query ?? '').trim();
    if (!query) throw new Error('customer_id or customer_query is required');

    const found = await this.customers.list(user, { search: query, take: 5 });
    const candidates = ((found as { data?: unknown[] }).data ?? []) as CustomerRow[];
    const inShop = candidates.filter((c) => !c.shopId || c.shopId === shopId);
    if (inShop.length === 0) {
      return { clarify: `No customer matches "${query}". Ask the user for the exact customer name or code.` };
    }
    const exact = inShop.filter(
      (c) =>
        c.customerCode?.toLowerCase() === query.toLowerCase() ||
        c.customerName?.toLowerCase() === query.toLowerCase(),
    );
    if (inShop.length > 1 && exact.length !== 1) {
      return {
        clarify: `Multiple customers match "${query}". Ask the user which one they mean.`,
        candidates: inShop.map((c) => ({
          id: c.id,
          customerCode: c.customerCode,
          customerName: c.customerName,
        })),
      };
    }
    return exact[0] ?? inShop[0];
  }

  private customerLabel(customer: CustomerRow): string {
    if (!customer.customerName) return customer.id;
    return `${customer.customerName}${customer.customerCode ? ` (${customer.customerCode})` : ''}`;
  }

  private async resolveLine(
    user: RequestUser,
    shopId: string,
    raw: DraftLineInput,
  ): Promise<ResolvedLine | { clarify: string; candidates?: unknown[] }> {
    const quantity = Number(raw.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error('Each item needs a positive quantity');
    }

    let product: ProductRow | null = null;
    if (typeof raw.product_id === 'string' && raw.product_id.trim()) {
      product = (await this.products.get(user, raw.product_id.trim())) as unknown as ProductRow;
    } else {
      const query = String(raw.product_query ?? '').trim();
      if (!query) throw new Error('Each item needs product_id or product_query');
      const found = await this.products.list(user, { search: query, shop_id: shopId, limit: 5 });
      const candidates = found.data as unknown as ProductRow[];
      if (candidates.length === 0) {
        return { clarify: `No product matches "${query}". Ask the user for the exact product name or code.` };
      }
      const exact = candidates.filter(
        (c) =>
          c.productCode?.toLowerCase() === query.toLowerCase() ||
          c.description?.toLowerCase() === query.toLowerCase(),
      );
      if (candidates.length > 1 && exact.length !== 1) {
        return {
          clarify: `Multiple products match "${query}". Ask the user which one they mean.`,
          candidates: candidates.map((c) => ({
            id: c.id,
            productCode: c.productCode,
            description: c.description,
          })),
        };
      }
      product = exact[0] ?? candidates[0];
    }
    if (!product?.id) throw new Error('Product could not be resolved');

    const unitPrice =
      raw.unit_price !== undefined && raw.unit_price !== null
        ? Number(raw.unit_price)
        : Number(product.sellingPrice);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return {
        clarify: `No valid unit price for ${product.description ?? product.id}. Ask the user for the price.`,
      };
    }

    return {
      productId: product.id,
      label: `${product.description ?? 'product'}${product.productCode ? ` (${product.productCode})` : ''}`,
      quantity,
      unitPrice,
    };
  }

  private resolveShopId(user: RequestUser, requested: unknown): string {
    const shopId =
      (typeof requested === 'string' && requested.trim()) || user.shopId || accessibleShopIds(user)[0];
    if (!shopId) throw new Error('No warehouse/shop is accessible for this account');
    return shopId;
  }

  private resolveDate(requested: unknown, field: string): string {
    const today = businessToday();
    if (typeof requested !== 'string' || !requested.trim()) return today;
    const date = requested.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${field} must be YYYY-MM-DD`);
    return date;
  }

  private async shopName(user: RequestUser, shopId: string): Promise<string> {
    try {
      const result = await this.shops.list(user, {} as never);
      const rows = (result as { data?: Array<{ id: string; shopName?: string; name?: string }> }).data ?? [];
      const shop = rows.find((row) => row.id === shopId);
      return shop?.shopName ?? shop?.name ?? shopId;
    } catch {
      return shopId;
    }
  }
}
