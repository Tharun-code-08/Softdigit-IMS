import { Prisma } from '@prisma/client';
import {
  cancelOrder,
  createInvoiceOrder,
  findOwnOrder,
  INVOICE_LINK,
  markOrderPaid,
  SHOPIFY_INVOICE_ACTION,
  type InvoiceOrder,
  type InvoiceOrderLine,
  type ShopifyOrderRef,
} from '@/common/integrations/shopify/shopify-invoice-orders';
import { ORDER_LINK } from '@/common/integrations/shopify/shopify-orders';
import type { Contract } from '../plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '../plugins/action-registry';
import { failure, final, PRODUCT_LINK, shopifyCall, shopifyStore, type ShopifyActionDeps } from './shopify-actions';

const amount = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

type Invoice = NonNullable<Awaited<ReturnType<ShopifyInvoiceSyncAction['invoice']>>>;

/**
 * Invoices out (#195): an issued SoftdigitIMS invoice becomes a Shopify order,
 * once, and the order follows the invoice after that: marked paid when it is
 * paid in full, cancelled when it is voided.
 *
 * - Its lines are the sales order's when the invoice covers the whole order:
 *   a linked product as its variant, price after discount and before tax, the
 *   line's tax. Otherwise one line for the invoice's amount.
 * - Already fulfilled, no receipt to the customer, stock left alone: the
 *   goods left through SoftdigitIMS, and the stock sync owns stock.
 * - Exactly once: the order is linked to the invoice, and an order SoftdigitIMS
 *   made for the invoice's number is found before another is made.
 * - Not sent: drafts, invoices voided before they were sent, and invoices for
 *   an order that came from Shopify (the order is already there).
 */
export class ShopifyInvoiceSyncAction implements WorkflowAction {
  readonly type = SHOPIFY_INVOICE_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: 'Send the invoice to Shopify as an order, then mark it paid or cancel it as the invoice changes (an invoice sync, #195).',
    params: { connection: { type: 'string', description: 'Name of a Shopify connection', required: true } },
  };

  constructor(private readonly deps: ShopifyActionDeps) {}

  /** The run's invoice, only if it is one of the company's. */
  invoice(ctx: ActionContext) {
    return this.deps.prisma.invoiceHeader.findFirst({
      where: { id: ctx.invoiceId, shop: { companyId: ctx.companyId } },
      select: {
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        status: true,
        currency: true,
        totalValue: true,
        taxAmount: true,
        paidValue: true,
        salesOrderId: true,
        customer: { select: { customerName: true, email: true } },
        salesOrder: {
          select: {
            totalValue: true,
            items: { select: { productId: true, quantity: true, uom: true, unitPrice: true, discountAmount: true, taxRate: true, taxAmount: true, product: { select: { productCode: true, description: true } } } },
          },
        },
      },
    });
  }

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.invoiceId) return final('no invoice to send');
    const store = await shopifyStore(this.deps.connections, params?.connection);
    if ('failed' in store) return store.failed;
    const { prisma } = this.deps;
    const invoice = await this.invoice(ctx);
    if (!invoice) return final(`invoice ${ctx.invoiceId} is not one of this company's`);
    const number = invoice.invoiceNumber;
    if (invoice.status === 'DRAFT') return { performed: true, detail: `shopify: ${number} is a draft; not sent` };
    if (invoice.salesOrderId) {
      const imported = await prisma.integrationLink.findUnique({
        where: { connectionId_entity_localId: { connectionId: store.id, entity: ORDER_LINK, localId: invoice.salesOrderId } },
        select: { externalId: true, detail: true },
      });
      if (imported) return { performed: true, detail: `shopify: ${number} is for Shopify order ${(imported.detail as { name?: string }).name ?? imported.externalId}; not sent back` };
    }
    const call = shopifyCall(this.deps, this.type, ctx);
    try {
      const link = await prisma.integrationLink.findUnique({
        where: { connectionId_entity_localId: { connectionId: store.id, entity: INVOICE_LINK, localId: invoice.id } },
        select: { id: true, externalId: true, detail: true },
      });
      let order: ShopifyOrderRef | null = link ? { id: link.externalId, ...(link.detail as Omit<ShopifyOrderRef, 'id'>) } : null;
      const notes: string[] = [];
      if (!order) {
        if (invoice.status === 'VOID') return { performed: true, detail: `shopify: ${number} is void; not sent` };
        const earlier = await findOwnOrder(store.access, number, call);
        order = earlier ?? (await createInvoiceOrder(store.access, await this.asOrder(store.id, invoice), call));
        notes.push(earlier ? `found ${order.name}, made for it earlier` : `created ${order.name}`);
      } else {
        notes.push(`${order.name} is in Shopify`);
      }
      // Level with the invoice.
      if (invoice.status === 'VOID' && !order.cancelled) {
        await cancelOrder(store.access, order.id, call);
        order = { ...order, cancelled: true };
        notes.push('cancelled it');
      } else if (invoice.status === 'PAID' && order.financialStatus !== 'PAID' && !order.cancelled) {
        await markOrderPaid(store.access, order.id, call);
        order = { ...order, financialStatus: 'PAID' };
        notes.push('marked it paid');
      }
      const detail = { name: order.name, financialStatus: order.financialStatus, cancelled: order.cancelled } as unknown as Prisma.InputJsonValue;
      await prisma.integrationLink.upsert({
        where: { connectionId_entity_localId: { connectionId: store.id, entity: INVOICE_LINK, localId: invoice.id } },
        create: { companyId: ctx.companyId, connectionId: store.id, entity: INVOICE_LINK, localId: invoice.id, externalId: order.id, detail },
        update: { detail },
      });
      return { performed: true, detail: `shopify: ${number}: ${notes.join(', ')}` };
    } catch (err) {
      return failure(err);
    }
  }

  /** The order for the invoice: the sales order's lines when it covers the whole order, else one line for its amount. */
  private async asOrder(connectionId: string, invoice: Invoice): Promise<InvoiceOrder> {
    const total = Number(invoice.totalValue);
    const tax = Number(invoice.taxAmount);
    const paid = Number(invoice.paidValue);
    const items = invoice.salesOrder && Math.abs(Number(invoice.salesOrder.totalValue) - total) < 0.01 ? invoice.salesOrder.items : [];
    const links = items.length
      ? await this.deps.prisma.integrationLink.findMany({
          where: { connectionId, entity: PRODUCT_LINK, localId: { in: items.map((i) => i.productId) } },
          select: { localId: true, externalId: true },
        })
      : [];
    const variantOf = new Map(links.map((l) => [l.localId, l.externalId]));
    const lines: InvoiceOrderLine[] = items.length
      ? items.map((item) => {
          const quantity = Number(item.quantity);
          const net = quantity * Number(item.unitPrice) - Number(item.discountAmount);
          // Shopify counts whole units: a fractional quantity goes as one line for its amount.
          const whole = Number.isInteger(quantity) && quantity > 0;
          const lineTax = Number(item.taxAmount);
          return {
            title: whole ? item.product.description : `${item.product.description} (${quantity} ${item.uom})`,
            sku: item.product.productCode,
            ...(whole && variantOf.has(item.productId) ? { variantId: variantOf.get(item.productId) } : {}),
            quantity: whole ? quantity : 1,
            unitPrice: amount(whole ? net / quantity : net),
            ...(lineTax > 0 ? { tax: { rate: Number(item.taxRate), amount: amount(lineTax) } } : {}),
          };
        })
      : [
          {
            title: `Invoice ${invoice.invoiceNumber}`,
            quantity: 1,
            unitPrice: amount(total - tax),
            ...(tax > 0 ? { tax: { rate: Math.round((tax / (total - tax)) * 10_000) / 10_000, amount: amount(tax) } } : {}),
          },
        ];
    return {
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate.toISOString(),
      currency: invoice.currency,
      lines,
      financialStatus: paid >= total ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'PENDING',
      customer: invoice.customer.email ? { email: invoice.customer.email, name: invoice.customer.customerName } : null,
    };
  }
}
