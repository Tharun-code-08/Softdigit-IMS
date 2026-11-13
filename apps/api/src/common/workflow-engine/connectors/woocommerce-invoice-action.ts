import { Prisma } from '@prisma/client';
import {
  createInvoiceOrder,
  findOwnOrder,
  setOrderStatus,
  storeCalculatesTaxes,
  WOO_INVOICE_ACTION,
  type WooInvoiceLine,
  type WooInvoiceOrder,
  type WooOrderRef,
} from '@/common/integrations/woocommerce/woocommerce-invoice-orders';
import { WOO_ORDER_LINK } from '@/common/integrations/woocommerce/woocommerce-orders';
import type { WooCall } from '@/common/integrations/woocommerce/woocommerce-rest';
import type { Contract } from '../plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '../plugins/action-registry';
import { INVOICE_LINK } from '@/common/integrations/shopify/shopify-invoice-orders';
import { linkOrFindBySku, restockAfterOrders, wooCall, wooFailure, wooFinal, wooStore, type WooActionDeps, type WooStore } from './woocommerce-actions';

const amount = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
/** A claim younger than this may still be making its order: a second run waits rather than make another. */
export const CLAIM_IN_FLIGHT_MS = 60_000;
/** The externalId of a claim: an order is being made for the invoice, its id not known yet. */
const PENDING = 'pending:';

type LinkDetail = { number?: string; status?: string; claimedAt?: string };
type Invoice = NonNullable<Awaited<ReturnType<WooInvoiceSyncAction['invoice']>>>;

/**
 * Invoices out to WooCommerce (#195): an issued SoftdigitIMS invoice becomes a
 * WooCommerce order, once, and the order follows the invoice after that:
 * completed when it is paid in full, cancelled when it is voided.
 *
 * - Its lines are the sales order's when the invoice covers the whole order:
 *   a product of the store (linked, or found by SKU) as a product line, its
 *   price after discount and before tax; anything else as a fee. Otherwise one
 *   fee for the invoice's amount. The invoice's tax is a fee too, so the
 *   order's total is the invoice's (see createInvoiceOrder).
 * - On hold until paid, completed when paid; no email to the customer.
 * - Exactly once: before the order is made the invoice is claimed (a link
 *   with no order yet), and a run that finds an old claim looks for the order
 *   made for it before making one; a claim still in flight makes it wait.
 * - Stock: WooCommerce takes stock for the order and gives it back when it is
 *   cancelled; where the connection's stock sync sends the invoice's shop, its
 *   products are set again to what the store may sell.
 * - Not sent: drafts, invoices voided before they were sent, and invoices for
 *   an order that came from the store (the order is already there).
 */
export class WooInvoiceSyncAction implements WorkflowAction {
  readonly type = WOO_INVOICE_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: 'Send the invoice to WooCommerce as an order, then complete or cancel it as the invoice changes (an invoice sync, #195).',
    params: { connection: { type: 'string', description: 'Name of a WooCommerce connection', required: true } },
  };

  constructor(
    private readonly deps: WooActionDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The run's invoice, only if it is one of the company's. */
  invoice(ctx: ActionContext) {
    return this.deps.prisma.invoiceHeader.findFirst({
      where: { id: ctx.invoiceId, shop: { companyId: ctx.companyId } },
      select: {
        id: true,
        shopId: true,
        invoiceNumber: true,
        invoiceDate: true,
        status: true,
        currency: true,
        totalValue: true,
        taxAmount: true,
        paidValue: true,
        salesOrderId: true,
        customer: { select: { customerName: true } },
        salesOrder: {
          select: {
            totalValue: true,
            items: { select: { productId: true, quantity: true, uom: true, unitPrice: true, discountAmount: true, product: { select: { productCode: true, description: true } } } },
          },
        },
      },
    });
  }

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.invoiceId) return wooFinal('no invoice to send');
    const store = await wooStore(this.deps.connections, params?.connection);
    if ('failed' in store) return store.failed;
    const { prisma } = this.deps;
    const invoice = await this.invoice(ctx);
    if (!invoice) return wooFinal(`invoice ${ctx.invoiceId} is not one of this company's`);
    const number = invoice.invoiceNumber;
    if (invoice.status === 'DRAFT') return { performed: true, detail: `woocommerce: ${number} is a draft; not sent` };
    if (invoice.salesOrderId) {
      const imported = await prisma.integrationLink.findUnique({
        where: { connectionId_entity_localId: { connectionId: store.id, entity: WOO_ORDER_LINK, localId: invoice.salesOrderId } },
        select: { externalId: true, detail: true },
      });
      if (imported) return { performed: true, detail: `woocommerce: ${number} is for WooCommerce order #${(imported.detail as { number?: string }).number ?? imported.externalId}; not sent back` };
    }
    const call = wooCall(this.deps, this.type, ctx);
    try {
      const where = { connectionId_entity_localId: { connectionId: store.id, entity: INVOICE_LINK, localId: invoice.id } };
      let link = await prisma.integrationLink.findUnique({ where, select: { id: true, externalId: true, detail: true, updatedAt: true } });
      const notes: string[] = [];
      let order: WooOrderRef;
      let products: { id: string; productCode: string }[] = [];
      let stockMoved = false;
      if (!link || link.externalId.startsWith(PENDING)) {
        if (!link && invoice.status === 'VOID') return { performed: true, detail: `woocommerce: ${number} is void; not sent` };
        let claimedAt: Date;
        if (!link) {
          // Claim it: a second run at the same time finds the claim and waits.
          claimedAt = this.now();
          const claimed = await this.claim(ctx, store, invoice.id, claimedAt);
          if (!claimed) return { performed: false, detail: `woocommerce: ${number} is being sent by another run; trying again`, retryable: true };
          link = claimed;
        } else {
          claimedAt = new Date((link.detail as LinkDetail).claimedAt ?? link.updatedAt);
          if (this.now().getTime() - claimedAt.getTime() < CLAIM_IN_FLIGHT_MS) {
            return { performed: false, detail: `woocommerce: ${number} is being sent by another run; trying again`, retryable: true };
          }
          // An old claim: the run that made it ended. Take it over, then look for its order.
          const taken = await prisma.integrationLink.updateMany({
            where: { id: link.id, updatedAt: link.updatedAt },
            data: { detail: { ...(link.detail as LinkDetail), claimedAt: this.now().toISOString() } as Prisma.InputJsonValue },
          });
          if (taken.count === 0) return { performed: false, detail: `woocommerce: ${number} is being sent by another run; trying again`, retryable: true };
        }
        const earlier = await findOwnOrder(store.access, invoice.id, claimedAt, call);
        if (earlier) {
          order = earlier;
          notes.push(`found #${order.number}, made for it earlier`);
        } else if (invoice.status === 'VOID') {
          // Voided before its order was made: nothing to send, and no claim to keep.
          await prisma.integrationLink.deleteMany({ where: { id: link.id } });
          return { performed: true, detail: `woocommerce: ${number} is void; not sent` };
        } else {
          const built = await this.asOrder(ctx, store, invoice, call);
          const made = await createInvoiceOrder(store.access, built.order, call);
          order = made;
          products = built.products;
          stockMoved = true;
          const total = Number(invoice.totalValue);
          notes.push(`created #${made.number} (${made.status})`);
          if (Number.isFinite(made.total) && Math.abs(made.total - total) > 0.01) notes.push(`WooCommerce's total ${amount(made.total)} differs from the invoice's ${amount(total)}`);
        }
        await prisma.integrationLink.update({ where: { id: link.id }, data: { externalId: String(order.id), detail: { number: order.number, status: order.status } as Prisma.InputJsonValue } });
      } else {
        const detail = link.detail as LinkDetail;
        order = { id: Number(link.externalId), number: detail.number ?? link.externalId, status: detail.status ?? '' };
        notes.push(`#${order.number} is in WooCommerce`);
      }

      // Level with the invoice.
      if (invoice.status === 'VOID' && order.status !== 'cancelled') {
        order = await setOrderStatus(store.access, order.id, 'cancelled', call);
        notes.push('cancelled it');
        stockMoved = true;
        products = products.length ? products : await this.lineProducts(invoice);
      } else if (invoice.status === 'PAID' && order.status === 'on-hold') {
        order = await setOrderStatus(store.access, order.id, 'completed', call);
        notes.push('completed it (paid)');
      }
      await prisma.integrationLink.update({ where: { id: link.id }, data: { detail: { number: order.number, status: order.status } as Prisma.InputJsonValue } });

      if (stockMoved && products.length) notes.push(...(await this.restock(ctx, store, invoice.shopId, products, call)));
      return { performed: true, detail: `woocommerce: ${number}: ${notes.join(', ')}` };
    } catch (err) {
      return wooFailure(err);
    }
  }

  /** Claims the invoice: a link with no order yet. Null when another run claimed it first. */
  private async claim(ctx: ActionContext, store: WooStore, invoiceId: string, at: Date) {
    try {
      return await this.deps.prisma.integrationLink.create({
        data: {
          companyId: ctx.companyId,
          connectionId: store.id,
          entity: INVOICE_LINK,
          localId: invoiceId,
          externalId: `${PENDING}${invoiceId}`,
          detail: { claimedAt: at.toISOString() } as Prisma.InputJsonValue,
        },
        select: { id: true, externalId: true, detail: true, updatedAt: true },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
      throw err;
    }
  }

  /** The sales order lines the invoice is made of, when it covers the whole order; else none. */
  private items(invoice: Invoice) {
    const total = Number(invoice.totalValue);
    return invoice.salesOrder && Math.abs(Number(invoice.salesOrder.totalValue) - total) < 0.01 ? invoice.salesOrder.items : [];
  }

  /** The products of the invoice's whole-unit lines: what WooCommerce may have taken or given back stock for. */
  private async lineProducts(invoice: Invoice) {
    return this.items(invoice)
      .filter((i) => Number.isInteger(Number(i.quantity)) && Number(i.quantity) > 0)
      .map((i) => ({ id: i.productId, productCode: i.product.productCode }));
  }

  /** The order for the invoice, and the products it has as product lines. */
  private async asOrder(ctx: ActionContext, store: WooStore, invoice: Invoice, call: WooCall): Promise<{ order: WooInvoiceOrder; products: { id: string; productCode: string }[] }> {
    const total = Number(invoice.totalValue);
    const tax = Number(invoice.taxAmount);
    const lines: WooInvoiceLine[] = [];
    const products: { id: string; productCode: string }[] = [];
    const items = this.items(invoice);
    for (const item of items) {
      const quantity = Number(item.quantity);
      const gross = quantity * Number(item.unitPrice);
      const net = gross - Number(item.discountAmount);
      // WooCommerce counts whole units: a fractional quantity goes as a fee for its amount.
      const whole = Number.isInteger(quantity) && quantity > 0;
      const link = whole ? await linkOrFindBySku(this.deps.prisma, ctx, store, { id: item.productId, productCode: item.product.productCode }, call) : null;
      if (link) {
        lines.push({
          kind: 'product',
          productId: link.ref.parentId ?? link.ref.id,
          ...(link.ref.parentId ? { variationId: link.ref.id } : {}),
          quantity,
          subtotal: amount(gross),
          total: amount(net),
        });
        products.push({ id: item.productId, productCode: item.product.productCode });
      } else {
        const name = whole ? `${item.product.description} (${item.product.productCode})` : `${item.product.description} (${quantity} ${item.uom})`;
        lines.push({ kind: 'fee', name: name.slice(0, 200), total: amount(net) });
      }
    }
    if (!items.length) lines.push({ kind: 'fee', name: `Invoice ${invoice.invoiceNumber}`, total: amount(total - tax) });
    const storeTaxes = lines.some((l) => l.kind === 'product') ? await storeCalculatesTaxes(store.access, call) : false;
    return {
      order: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate: invoice.invoiceDate.toISOString().slice(0, 10),
        currency: invoice.currency,
        customerName: invoice.customer.customerName,
        paid: Number(invoice.paidValue) >= total,
        lines,
        tax: amount(tax),
        storeTaxes,
      },
      products,
    };
  }

  /** Sets the products' stock again; never fails the run, whose order is made (the next stock change sets it anyway). */
  private async restock(ctx: ActionContext, store: WooStore, shopId: string, products: { id: string; productCode: string }[], call: WooCall): Promise<string[]> {
    try {
      const notes = await restockAfterOrders(this.deps, ctx, store, shopId, products, call);
      return notes.length ? [`set ${notes.join(', ')}`] : [];
    } catch (err) {
      return [`stock not set (${wooFailure(err).detail.replace(/^woocommerce: /, '')})`];
    }
  }
}
