import { Prisma } from '@prisma/client';
import {
  lineAmounts,
  ordersChangedSince,
  skipReason,
  WOO_ORDER_LINK,
  WOO_ORDERS_ACTION,
  WOO_ORDERS_PER_PAGE,
  WOO_SAME_SECOND_PAGES,
  type WooOrder,
} from '@/common/integrations/woocommerce/woocommerce-orders';
import type { RequestUser } from '@/common/types/request-user';
import { restockAfterOrders, wooCall, wooFailure, wooFinal, wooStore, type WooActionDeps, type WooStore } from '@/common/workflow-engine/connectors/woocommerce-actions';
import type { Contract } from '@/common/workflow-engine/plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '@/common/workflow-engine/plugins/action-registry';
import type { SalesOrdersService } from '../../sales-orders/sales-orders.service';
import { importCustomer, refusalMessage, syncActingUser } from '../order-import';

export type WooOrdersImportDeps = WooActionDeps & { readonly salesOrders: Pick<SalesOrdersService, 'create'> };

/** The customer codes of a store's buyers: WOO-{CONNECTION}-{account id}, or -O{order id} for a guest. */
export const wooCustomerCode = (connection: string, order: Pick<WooOrder, 'id' | 'customerId'>) =>
  `WOO-${connection.toUpperCase()}-${order.customerId > 0 ? order.customerId : `O${order.id}`}`;
/** The store's shared customer, for orders with neither email nor phone. */
export const wooOnlineCustomerCode = (connection: string) => `WOO-${connection.toUpperCase()}-ONLINE`;

/**
 * Orders in from WooCommerce (#195): the store's new sales (orders on hold,
 * processing or completed) become sales orders in the sync's shop, oldest
 * change first, each exactly once.
 *
 * - Each order is linked to its sales order (integration_links), and created
 *   with the idempotency key woocommerce-order:{connection}:{id} (order ids are
 *   only unique within a store), so a retry or a second run never makes another.
 * - Lines match products by SKU (the product code) among the shop's products;
 *   lines without a SKU are left out and noted, as are shipping and fees. An
 *   SKU that is not a product of the shop stops the run at that order, with the
 *   cursor before it, so it is imported once the product exists.
 * - Orders SoftdigitIMS made itself (created_via softdigit-ims) and orders with
 *   no line with a SKU are skipped.
 * - The customer is the shop's customer with the order's billing email, or a
 *   new one; an order with neither email nor phone goes to the store's shared
 *   online customer.
 * - The sales order is made as the user who created the sync, with that
 *   user's permissions and the company's plan.
 * - Its products' stock is set again where the connection's stock sync sends
 *   this shop's stock: the open sales order now holds what WooCommerce took
 *   when the order was paid (see availableToSell).
 *
 * The sync's cursor is the last order's modification time. A run reads one
 * page; a full page makes the sync due again at once, to catch up. A page whose
 * orders all share one second (a bulk edit) cannot move the cursor, so the run
 * reads on to the next second.
 */
export class WooOrdersImportAction implements WorkflowAction {
  readonly type = WOO_ORDERS_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Import the store's new orders as sales orders in a shop (an order sync, #195).",
    params: {
      connection: { type: 'string', description: 'Name of a WooCommerce connection', required: true },
      shopId: { type: 'string', description: 'The shop the sales orders are made in', required: true },
    },
  };

  constructor(private readonly deps: WooOrdersImportDeps) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.syncId) return wooFinal('no sync to import for');
    if (typeof params?.shopId !== 'string') return wooFinal('no shop named');
    const shopId = params.shopId;
    const store = await wooStore(this.deps.connections, params.connection);
    if ('failed' in store) return store.failed;
    const { prisma } = this.deps;
    const sync = await prisma.integrationSync.findFirst({ where: { id: ctx.syncId, companyId: ctx.companyId }, select: { id: true, cursorAt: true, createdById: true } });
    if (!sync) return wooFinal('its sync no longer exists');
    const user = await syncActingUser(prisma, ctx.companyId, sync.createdById);
    if (!user) return wooFinal('the user who created the sync can no longer act for the company; create the sync again as an active user');

    const imported: string[] = [];
    const skipped: string[] = [];
    const restocked: string[] = [];
    const summary = () =>
      [
        imported.length ? `imported ${imported.length} order(s): ${imported.join(', ')}` : 'no new orders',
        skipped.length ? `skipped ${skipped.join(', ')}` : '',
        restocked.length ? `set ${restocked.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ');
    const call = wooCall(this.deps, this.type, ctx);
    try {
      let page = 1;
      let read = await ordersChangedSince(store.access, sync.cursorAt, call, page);
      for (;;) {
        const links = read.orders.length
          ? await prisma.integrationLink.findMany({ where: { connectionId: store.id, entity: WOO_ORDER_LINK, externalId: { in: read.orders.map((o) => String(o.id)) } }, select: { externalId: true } })
          : [];
        const linked = new Set(links.map((l) => l.externalId));
        for (const order of read.orders) {
          if (!linked.has(String(order.id))) {
            const reason = skipReason(order);
            if (reason) skipped.push(`#${order.number} (${reason})`);
            else {
              const made = await this.importOrder(ctx, user, store, shopId, order);
              // Stop here, the cursor before this order: it is imported once the problem is fixed.
              if ('problem' in made) return { performed: false, detail: `woocommerce: ${summary()}; stopped at #${order.number}: ${made.problem}`, retryable: false };
              imported.push(`#${order.number} → ${made.soNumber}`);
              restocked.push(...(await this.restock(ctx, store, shopId, made.products, call)));
            }
          }
          await prisma.integrationSync.update({ where: { id: sync.id }, data: { cursorAt: new Date(order.modifiedAt), cursorId: null } });
        }
        // A full page all in one second: the next run would read it again, so read on now.
        const sameSecond = read.more && read.orders.length === WOO_ORDERS_PER_PAGE && read.orders[0].modifiedAt === read.orders.at(-1)!.modifiedAt;
        if (!sameSecond) break;
        if (page >= WOO_SAME_SECOND_PAGES) {
          return wooFinal(`${summary()}; more than ${WOO_ORDERS_PER_PAGE * WOO_SAME_SECOND_PAGES} orders changed at ${read.orders[0].modifiedAt}: reset the sync past that time`);
        }
        page += 1;
        read = await ordersChangedSince(store.access, sync.cursorAt, call, page);
      }
      // A full page: more may be waiting.
      if (read.more) await prisma.integrationSync.update({ where: { id: sync.id }, data: { nextRunAt: new Date() } });
      return { performed: true, detail: `woocommerce: ${summary()}` };
    } catch (err) {
      const result = wooFailure(err);
      return { ...result, detail: imported.length ? `${result.detail} (after ${summary()})` : result.detail };
    }
  }

  /** Sets the imported order's products' stock again; never fails the import, which is done (the next stock change sets it anyway). */
  private async restock(ctx: ActionContext, store: WooStore, shopId: string, products: { id: string; productCode: string }[], call: ReturnType<typeof wooCall>): Promise<string[]> {
    try {
      return await restockAfterOrders(this.deps, ctx, store, shopId, products, call);
    } catch (err) {
      return [`stock not set (${wooFailure(err).detail.replace(/^woocommerce: /, '')})`];
    }
  }

  /** The sales order for one WooCommerce order, linked to it; or why it cannot be made yet. */
  private async importOrder(
    ctx: ActionContext,
    user: RequestUser,
    store: { id: string; name: string },
    shopId: string,
    order: WooOrder,
  ): Promise<{ soNumber: string; products: { id: string; productCode: string }[] } | { problem: string }> {
    const lines = order.lines.filter((l) => l.sku && l.quantity > 0);
    const left = order.lines.filter((l) => !l.sku && l.quantity > 0);
    const codes = [...new Set(lines.map((l) => l.sku!))];
    const products = await this.deps.prisma.product.findMany({
      where: { productCode: { in: codes }, plants: { some: { shopId, shop: { companyId: ctx.companyId } } } },
      select: { id: true, productCode: true, uom: true },
    });
    const missing = codes.filter((code) => !products.some((p) => p.productCode === code));
    if (missing.length) return { problem: `SKU ${missing.join(', ')} is not a product of this shop` };

    const customerId = await importCustomer(this.deps.prisma, user, shopId, {
      email: order.billing.email,
      phone: order.billing.phone,
      name: [order.billing.firstName, order.billing.lastName].filter(Boolean).join(' ') || order.billing.company,
      code: wooCustomerCode(store.name, order),
      online: { code: wooOnlineCustomerCode(store.name), name: `WooCommerce online customer (${store.name})` },
    });
    const notes = [`WooCommerce order #${order.number}`, ...(left.length ? [`left out: ${left.map((l) => `${l.quantity} × ${l.name}`).join(', ')} (no SKU)`] : [])];
    try {
      const salesOrder = (await this.deps.salesOrders.create(user, {
        shopId,
        customerId,
        orderDate: order.createdAt,
        ...(order.currency ? { currency: order.currency } : {}),
        remarks: notes.join('; ').slice(0, 1000),
        items: lines.map((line) => {
          const product = products.find((p) => p.productCode === line.sku)!;
          return { productId: product.id, quantity: line.quantity, uom: product.uom, ...lineAmounts(line) };
        }),
        // The same order is never made twice, even by two runs at once; order ids are a store's own.
        idempotencyKey: `woocommerce-order:${store.id}:${order.id}`,
      } as Parameters<SalesOrdersService['create']>[1])) as { id: string; soNumber: string };
      await this.deps.prisma.integrationLink.upsert({
        where: { connectionId_entity_localId: { connectionId: store.id, entity: WOO_ORDER_LINK, localId: salesOrder.id } },
        create: {
          companyId: ctx.companyId,
          connectionId: store.id,
          entity: WOO_ORDER_LINK,
          localId: salesOrder.id,
          externalId: String(order.id),
          detail: { number: order.number } as Prisma.InputJsonValue,
        },
        update: {},
      });
      return { soNumber: salesOrder.soNumber, products: products.map((p) => ({ id: p.id, productCode: p.productCode })) };
    } catch (err) {
      // Refused by the sales order rules (the plan, a validation): needs a person.
      return { problem: refusalMessage(err) };
    }
  }
}
