import { HttpException, Injectable, OnModuleInit } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { InvoicesService } from '@/modules/invoices/invoices.service';
import { SalesOrdersService } from '@/modules/sales-orders/sales-orders.service';
import { ShopsService } from '@/modules/shops/shops.service';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { ToolRefusal } from '../tool-refusal';
import { PartyFinderService } from '../party-finder.service';
import { allFound, askAll, notUsable, readLines, settleLines, stockLines, type SaidLine, type SettledLine } from '../order-lines';
import { ProductFinder, ProductFinderService } from '../product-finder.service';
import { perUnitMoney } from '@/modules/units/stock-unit';
import { documentDate, saidDate, saidNumber } from '../said-values';

const CREATE_INVOICE = 'sales.create_invoice';

type InvoiceResult = { id?: string; invoiceNumber?: string; totalValue?: unknown };

type CustomerRow = {
  id: string;
  customerCode?: string | null;
  customerName?: string;
  shopId?: string | null;
};

type SalesOrderRow = {
  id: string;
  soNumber?: string;
  status?: string;
  shopId?: string;
  customerId?: string;
  totalValue?: unknown;
  customer?: { id: string; customerCode?: string | null; customerName?: string | null } | null;
  items?: Array<{ quantity: unknown; uom?: string | null; description?: string | null; product?: { description?: string | null } | null }>;
};

/** A line as `InvoicesService` takes it: a product, or a described service or charge. */
type SoldLine = { productId?: string; description?: string; quantity: number; uom?: string; unitPrice?: number };
type PricedInvoice = {
  lines: Array<{ description: string; quantity: unknown; uom?: string | null; unitPrice: unknown; taxableValue: unknown; lineValue: unknown; entryQuantity?: unknown; entryUom?: string | null; entryRate?: unknown }>;
  totals: { totalValue: unknown; taxAmount: unknown; discountAmount: unknown };
  /** MRP pricing: the prices have GST in them. */
  pricesIncludeTax: boolean;
  creditLimitWarning: string | null;
};

function money(value: unknown): string {
  const num = Number(value ?? 0);
  return `₹${Number.isFinite(num) ? num.toLocaleString('en-IN') : String(value)}`;
}

/**
 * Phase 3 write tools for invoicing. The tool NEVER creates the invoice: it
 * validates + resolves the request into a service-layer payload, stores it as
 * an AgentTask draft, and the user's explicit "approve" executes it through
 * InvoicesService with an idempotency key. UNLIKE the PO/SO/GR tools, the
 * approved document is not an ERP draft — InvoicesService.create ISSUES the
 * invoice immediately and auto-emails the customer when invoice emails are
 * enabled, so the draft summary warns the user before they approve.
 */
@Injectable()
export class InvoiceWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly shops: ShopsService,
    private readonly salesOrders: SalesOrdersService,
    private readonly invoices: InvoicesService,
    private readonly subscriptions: SubscriptionService,
    private readonly parties: PartyFinderService,
    private readonly finder: ProductFinderService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'create_invoice',
      id: CREATE_INVOICE,
      description:
        'Draft a customer invoice for the user to approve. This does NOT create the invoice — it creates a ' +
        'pending draft; the user must reply "approve" first. IMPORTANT: on approval the invoice is ISSUED ' +
        'immediately (not an ERP draft) and, when invoice emails are enabled, the customer is emailed a copy ' +
        'automatically — make sure the user understands this. Two ways to use it: (a) pass sales_order_id or an ' +
        'exact sales_order_number to invoice a confirmed sales order — customer, items and total come from the order; ' +
        'or (b) pass the customer (customer_query, or walk_in_name for a buyer who is not on file) and items: each has product_query (the name or code as the person wrote it: the app finds the product) and quantity; ' +
        'unit_price only when the person gave one. A service or charge that is no product has description and unit_price instead. GST and the total are worked out by the app: never work them out yourself. The app shows the draft itself: tell the person in one line that it is ready, and do not repeat it.',
      inputSchema: {
        type: 'object',
        properties: {
          sales_order_id: { type: 'string', description: 'Sales order id to invoice (customer and total default from it)' },
          sales_order_number: { type: 'string', description: 'Exact SO number, e.g. SO-00042, when the id is unknown' },
          items: {
            type: 'array',
            description: 'What is sold (not with a sales order)',
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string' },
                product_query: { type: 'string', description: 'Product name or code as the person wrote it' },
                description: { type: 'string', description: 'Only for a service or charge that is not a product' },
                quantity: { type: 'number', exclusiveMinimum: 0 },
                unit: { type: 'string', description: 'The unit written next to the quantity (kg, g, box, pcs...). Copy it as written; leave it out when the person gave none' },
                unit_price: { type: 'number', minimum: 0, description: 'Price of one in ₹, only when the person gave it' },
              },
              required: ['quantity'],
            },
          },
          walk_in_name: { type: 'string', description: "The buyer's name, for a walk-in sale to someone who is not a customer on file" },
          walk_in_phone: { type: 'string', description: "The walk-in buyer's mobile number, when given" },
          customer_id: { type: 'string', description: 'Customer id for a standalone invoice' },
          customer_query: { type: 'string', description: 'Customer name or code, used when customer_id is unknown' },
          shop_id: { type: 'string', description: "Warehouse/shop id (defaults to the sales order's shop, else the user's shop)" },
          invoice_date: { type: 'string', description: 'Invoice date YYYY-MM-DD (defaults to today, must not be in the future)' },
          due_date: { type: 'string', description: 'Payment due date YYYY-MM-DD (may be in the future)' },
          remarks: { type: 'string' },
        },
        required: [],
      },
      requiredPermission: 'shop:write',
      featureFlag: 'sales',
      requiredModule: 'invoices',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      phoneConfirm: true,
      handler: (ctx, input) => this.draftInvoice(ctx, input),
    });

    this.executor.registerRunner({
      name: CREATE_INVOICE,
      run: async (user, payload, task, step) => {
        await this.subscriptions.assertTrialDocumentCap(user.companyId, 'invoices');
        return this.invoices.create(user, {
          ...(payload as never as Parameters<InvoicesService['create']>[1]),
          // Deterministic per step: a re-run after a transient failure returns
          // the already-issued invoice instead of issuing (and emailing) twice.
          idempotencyKey: `agent-task:${task.id}:${step.order}`,
        });
      },
      verify: (result) => {
        const invoice = result as InvoiceResult;
        if (!invoice?.id || !invoice?.invoiceNumber) {
          throw new Error('Invoice creation returned an unexpected result shape');
        }
      },
      describe: (result) => {
        const invoice = result as InvoiceResult;
        return (
          `✅ Invoice *${invoice.invoiceNumber}* issued: ${money(invoice.totalValue)}.`
        );
      },
    });
  }

  /** The draft of an invoice, for the WhatsApp forms and menu: the same draft the assistant's tool makes. */
  draftInvoiceFromForm(ctx: AgentToolContext, input: Record<string, unknown>): Promise<unknown> {
    // The form takes one amount and what it is for: that is the invoice's line, so the document says what was sold.
    const { total_value: amount, ...rest } = input;
    const line = amount !== undefined && !input.items && !input.sales_order_id && !input.sales_order_number;
    const what = typeof input.remarks === 'string' && input.remarks.trim() ? input.remarks.trim().slice(0, 300) : 'Goods and services as agreed';
    return this.draftInvoice(ctx, line ? { ...rest, items: [{ description: what, quantity: 1, unit_price: amount }] } : input);
  }

  private async draftInvoice(
    ctx: AgentToolContext,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) {
      throw new Error('Invoice drafting is only available in a chat conversation');
    }

    const salesOrder = await this.resolveSalesOrder(ctx.user, input);
    if (salesOrder && 'clarify' in salesOrder) return salesOrder;

    // A linked SO pins the shop; otherwise fall back to the requested/user shop.
    const shopId = salesOrder?.shopId ?? this.resolveShopId(ctx.user, input.shop_id);

    let customerId: string | undefined;
    let customerLabel: string;
    const buyer = typeof input.walk_in_name === 'string' ? input.walk_in_name.trim().slice(0, 120) : '';
    const buyerPhone = typeof input.walk_in_phone === 'string' || typeof input.walk_in_phone === 'number' ? String(input.walk_in_phone).trim().slice(0, 20) : '';
    if (!salesOrder && buyer) {
      customerLabel = `${buyer}${buyerPhone ? `, ${buyerPhone}` : ''} (walk-in)`;
    } else if (salesOrder) {
      if (!salesOrder.customerId) throw new ToolRefusal('The sales order has no customer to invoice');
      customerId = salesOrder.customerId;
      customerLabel = salesOrder.customer
        ? this.customerLabel(salesOrder.customer as CustomerRow)
        : salesOrder.customerId;
    } else {
      const customer = await this.resolveCustomer(ctx.user, shopId, input);
      if ('clarify' in customer) return customer; // model asks the user to disambiguate
      customerId = customer.id;
      customerLabel = this.customerLabel(customer);
    }

    const invoiceDate = documentDate(input.invoice_date, 'The invoice date');
    const dueDate =
      typeof input.due_date === 'string' && input.due_date.trim()
        ? this.resolveDueDate(input.due_date, invoiceDate)
        : undefined;

    let totalValue: number;
    let sold: SoldLine[] = [];
    let goods: string[] = [];
    if (salesOrder) {
      totalValue = Number(input.total_value ?? salesOrder.totalValue);
      if (!Number.isFinite(totalValue) || totalValue < 0) throw new ToolRefusal('total_value must be a non-negative amount');
      goods = (salesOrder.items ?? []).map((i) => `- ${Number(i.quantity)} ${i.uom ?? ''} × ${i.product?.description ?? i.description ?? 'item'}`.replace('  ', ' '));
    } else {
      const read = await this.sold(ctx.user, shopId, input.items);
      if ('clarify' in read) return read;
      sold = read;
      // The same sums as when it is saved: price lists, GST by HSN code and place, rounding. What is approved is what is issued.
      const priced = await this.priced(ctx.user, { shopId, invoiceDate, items: sold, ...(buyer ? { walkIn: true, walkInName: buyer, ...(buyerPhone ? { walkInPhone: buyerPhone } : {}) } : { customerId }) });
      totalValue = Number(priced.totals.totalValue);
      goods = [
        ...priced.lines.map((l, i) => {
          const [quantity, unit, rate] = l.entryQuantity ? [l.entryQuantity, l.entryUom, l.entryRate] : [l.quantity, l.uom, l.unitPrice];
          return `- ${Number(quantity)}${sold[i]?.productId ? ` ${unit ?? ''}` : ''} × ${l.description} @ ${money(rate)} = ${money(priced.pricesIncludeTax ? l.lineValue : l.taxableValue)}`;
        }),
        ...(Number(priced.totals.discountAmount) > 0 ? [`Discount: ${money(priced.totals.discountAmount)}`] : []),
        Number(priced.totals.taxAmount) > 0 ? `GST${priced.pricesIncludeTax ? ' (in the prices)' : ''}: ${money(priced.totals.taxAmount)}` : 'GST: none',
        ...(priced.creditLimitWarning ? [`⚠️ ${priced.creditLimitWarning}`] : []),
      ];
    }

    const shopName = await this.shopName(ctx.user, shopId);
    const payload = {
      shopId,
      ...(customerId ? { customerId } : { walkIn: true, walkInName: buyer, ...(buyerPhone ? { walkInPhone: buyerPhone } : {}) }),
      invoiceDate,
      totalValue,
      ...(sold.length ? { items: sold } : {}),
      ...(salesOrder ? { salesOrderId: salesOrder.id } : {}),
      ...(dueDate ? { dueDate } : {}),
      ...(typeof input.remarks === 'string' && input.remarks.trim()
        ? { remarks: input.remarks.trim() }
        : {}),
    };

    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type: CREATE_INVOICE,
      payload,
      summary: this.buildSummary({
        customerLabel,
        shopName,
        invoiceDate,
        dueDate,
        soNumber: salesOrder?.soNumber,
        goods,
        totalValue,
        remarks: payload.remarks,
      }),
      steps: [CREATE_INVOICE],
    });

    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must reply "approve" to issue the invoice, "cancel" to discard, or describe changes.',
    };
  }

  /** What is sold, as the invoice takes it; or what to ask. */
  private async sold(user: RequestUser, shopId: string, raw: unknown): Promise<SoldLine[] | { clarify: string; candidates?: unknown[] }> {
    const items = Array.isArray(raw) ? (raw as SaidLine[]).slice(0, 200) : [];
    if (!items.length) throw new ToolRefusal('The items are missing. An invoice shows what was sold: pass the products and quantities from the chat as items, or ask the person what was sold and how many.');
    const isGoods = (i: SaidLine) => Boolean(ProductFinder.said(i ?? {}));
    const goods = items.filter(isGoods);
    const settled: SettledLine[] = [];
    if (goods.length) {
      const read = readLines(await this.finder.open(user, { shopId }), goods);
      if (!allFound(read)) return notUsable(read) ?? askAll(read);
      const lines = settleLines(read, { field: 'unit_price', own: (p) => p.sellingPrice });
      if (!lines) {
        const units = stockLines(read);
        return 'clarify' in units ? units : { clarify: 'Ask the person what the price is for: one kilo or litre, or the whole quantity.' };
      }
      settled.push(...lines);
    }
    return items.map((item): SoldLine => {
      if (isGoods(item)) {
        const line = settled.shift()!;
        // A price is passed only when it was said: else the price list or the product's own price applies.
        return { productId: line.found.id, quantity: line.quantity, ...(line.uom ? { uom: line.uom } : {}), ...(saidNumber(item.unit_price) === null ? {} : { unitPrice: perUnitMoney(line.rate) }) };
      }
      const description = typeof item?.description === 'string' ? item.description.trim().slice(0, 300) : '';
      const [quantity, unitPrice] = [saidNumber(item?.quantity) ?? 1, saidNumber(item?.unit_price)];
      if (!description) throw new ToolRefusal('Each item needs product_query (a product), or description and unit_price (a service or charge).');
      if (unitPrice === null || unitPrice < 0 || quantity <= 0) throw new ToolRefusal(`"${description}" is no product, so it needs a price. Ask the person how much it is.`);
      return { description, quantity, unitPrice: perUnitMoney(unitPrice) };
    });
  }

  /** The invoice worked out by the server, not saved. What it refuses (a wrong phone number, a customer of another store) is said to the person. */
  private async priced(user: RequestUser, dto: Record<string, unknown>): Promise<PricedInvoice> {
    try {
      return (await this.invoices.preview(user, dto as never)) as unknown as PricedInvoice;
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) throw new ToolRefusal(err.message);
      throw err;
    }
  }

  private buildSummary(draft: {
    customerLabel: string;
    shopName: string;
    invoiceDate: string;
    dueDate?: string;
    soNumber?: string;
    goods: string[];
    totalValue: number;
    remarks?: string;
  }): string {
    return [
      `💳 *Invoice draft*`,
      `Customer: ${draft.customerLabel}`,
      `Shop: ${draft.shopName}`,
      `Invoice date: ${draft.invoiceDate}`,
      ...(draft.dueDate ? [`Due date: ${draft.dueDate}`] : []),
      ...(draft.soNumber ? [`Linked sales order: ${draft.soNumber}`] : []),
      ...draft.goods,
      `*Total: ${money(draft.totalValue)}*`,
      ...(draft.remarks ? [`Remarks: ${draft.remarks}`] : []),
      '',
      '⚠️ Approving issues it at once, and emails it to the customer if invoice emails are on.',
      'Reply *approve* to issue this invoice, *cancel* to discard, or tell me what to change.',
    ].join('\n');
  }

  /**
   * Resolve an optional linked sales order: by id via the scoped get(), or by
   * exact SO number against the most recent orders. Confirms it is in an
   * invoiceable state up-front so the user hears about problems before
   * approving, not as an execution failure (the service re-validates in-tx).
   */
  private async resolveSalesOrder(
    user: RequestUser,
    input: Record<string, unknown>,
  ): Promise<SalesOrderRow | { clarify: string; candidates?: unknown[] } | undefined> {
    let so: SalesOrderRow | undefined;
    if (typeof input.sales_order_id === 'string' && input.sales_order_id.trim()) {
      so = (await this.salesOrders.get(user, input.sales_order_id.trim())) as unknown as SalesOrderRow;
    } else if (typeof input.sales_order_number === 'string' && input.sales_order_number.trim()) {
      const query = input.sales_order_number.trim().toLowerCase();
      const found = await this.salesOrders.list(user, { take: 50 });
      const rows = ((found as { data?: unknown[] }).data ?? []) as SalesOrderRow[];
      so = rows.find((row) => row.soNumber?.toLowerCase() === query);
      if (!so) {
        return {
          clarify: `No recent sales order matches "${input.sales_order_number}". Ask the user for the exact SO number or id.`,
        };
      }
    } else {
      return undefined;
    }

    if (so.status === 'DRAFT' || so.status === 'CANCELLED') {
      return {
        clarify: `Sales order ${so.soNumber ?? so.id} is ${so.status} and cannot be invoiced. It must be confirmed first.`,
      };
    }
    return so;
  }

  private async resolveCustomer(user: RequestUser, shopId: string, input: Record<string, unknown>): Promise<CustomerRow | { clarify: string; candidates?: unknown[] }> {
    const id = typeof input.customer_id === 'string' ? input.customer_id.trim() : '';
    const said = String(input.customer_query ?? '').trim() || id;
    if (!said) throw new ToolRefusal('No customer or sales order was given. Ask the person who the invoice is for.');
    const found = await this.parties.customer(user, said, shopId);
    // Someone who buys once need not be added first.
    return 'clarify' in found && !found.candidates?.length ? { clarify: `${found.clarify} Or, for someone who buys once, call create_invoice again with walk_in_name (and walk_in_phone).` } : found;
  }

  private customerLabel(customer: CustomerRow): string {
    if (!customer.customerName) return customer.id;
    return `${customer.customerName}${customer.customerCode ? ` (${customer.customerCode})` : ''}`;
  }

  private resolveShopId(user: RequestUser, requested: unknown): string {
    const shopId =
      (typeof requested === 'string' && requested.trim()) || user.shopId || accessibleShopIds(user)[0];
    if (!shopId) throw new ToolRefusal('No warehouse/shop is accessible for this account');
    return shopId;
  }

  private resolveDueDate(requested: string, invoiceDate: string): string {
    const date = saidDate(requested);
    if (!date) throw new ToolRefusal(`The due date "${requested.slice(0, 40)}" is not a date. Write it as YYYY-MM-DD.`);
    if (date < invoiceDate) throw new ToolRefusal('The due date cannot be before the invoice date.');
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
