import { Prisma } from '@prisma/client';
import { resolveRolePermissions } from '@/common/auth/role-permissions';
import { LINES_PER_ORDER, lineAmounts, ORDER_LINK, ordersChangedSince, SHOPIFY_ORDERS_ACTION, skipReason, type ShopifyOrder } from '@/common/integrations/shopify/shopify-orders';
import type { RequestUser } from '@/common/types/request-user';
import { failure, final, shopifyCall, shopifyStore, type ShopifyActionDeps } from '@/common/workflow-engine/connectors/shopify-actions';
import type { Contract } from '@/common/workflow-engine/plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '@/common/workflow-engine/plugins/action-registry';
import type { SalesOrdersService } from '../../sales-orders/sales-orders.service';

/** The default customer of an order with no email or phone. */
export const ONLINE_CUSTOMER_CODE = 'SHOPIFY-ONLINE';

export type OrdersImportDeps = ShopifyActionDeps & { readonly salesOrders: Pick<SalesOrdersService, 'create'> };

/**
 * Orders in (#195): the store's new orders become sales orders in the sync's
 * shop, oldest change first, each exactly once.
 *
 * - Each order is linked to its sales order (integration_links), and created
 *   with the idempotency key shopify-order:{id}, so a retry or a second run
 *   never makes another.
 * - Lines match products by SKU (the product code) among the shop's products;
 *   lines without a SKU (a custom item) are left out and noted. An SKU that is
 *   not a product of the shop stops the run at that order, with the cursor
 *   before it, so it is imported once the product exists.
 * - Test and cancelled orders, orders with no line with a SKU, and orders
 *   SoftdigitIMS made itself are skipped.
 * - The customer is the shop's customer with the order's email, or a new one;
 *   an order with neither email nor phone goes to SHOPIFY-ONLINE.
 * - The sales order is made as the user who created the sync, with that
 *   user's permissions and the company's plan.
 *
 * The sync's cursor is the last order's update time; a full page makes the
 * sync due again at once, to catch up.
 */
export class ShopifyOrdersImportAction implements WorkflowAction {
  readonly type = SHOPIFY_ORDERS_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Import the store's new orders as sales orders in a shop (an order sync, #195).",
    params: {
      connection: { type: 'string', description: 'Name of a Shopify connection', required: true },
      shopId: { type: 'string', description: 'The shop the sales orders are made in', required: true },
    },
  };

  constructor(private readonly deps: OrdersImportDeps) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.syncId) return final('no sync to import for');
    if (typeof params?.shopId !== 'string') return final('no shop named');
    const shopId = params.shopId;
    const store = await shopifyStore(this.deps.connections, params.connection);
    if ('failed' in store) return store.failed;
    const { prisma } = this.deps;
    const sync = await prisma.integrationSync.findFirst({ where: { id: ctx.syncId, companyId: ctx.companyId }, select: { id: true, cursorAt: true, createdById: true } });
    if (!sync) return final('its sync no longer exists');
    const user = await this.actingUser(ctx.companyId, sync.createdById);
    if (!user) return final('the user who created the sync can no longer act for the company; create the sync again as an active user');

    const imported: string[] = [];
    const skipped: string[] = [];
    const summary = () =>
      [imported.length ? `imported ${imported.length} order(s): ${imported.join(', ')}` : 'no new orders', skipped.length ? `skipped ${skipped.join(', ')}` : '']
        .filter(Boolean)
        .join('; ');
    try {
      const page = await ordersChangedSince(store.access, sync.cursorAt, shopifyCall(this.deps, this.type, ctx));
      for (const order of page.orders) {
        const linked = await prisma.integrationLink.findUnique({
          where: { connectionId_entity_externalId: { connectionId: store.id, entity: ORDER_LINK, externalId: order.id } },
          select: { id: true },
        });
        if (!linked) {
          const reason = skipReason(order);
          if (reason) skipped.push(`${order.name} (${reason})`);
          else {
            const made = await this.importOrder(ctx, user, store.id, shopId, order);
            // Stop here, the cursor before this order: it is imported once the problem is fixed.
            if ('problem' in made) return { performed: false, detail: `shopify: ${summary()}; stopped at ${order.name}: ${made.problem}`, retryable: false };
            imported.push(`${order.name} → ${made.soNumber}`);
          }
        }
        await prisma.integrationSync.update({ where: { id: sync.id }, data: { cursorAt: new Date(order.updatedAt), cursorId: null } });
      }
      // A full page: more may be waiting.
      if (page.more) await prisma.integrationSync.update({ where: { id: sync.id }, data: { nextRunAt: new Date() } });
      return { performed: true, detail: `shopify: ${summary()}` };
    } catch (err) {
      const result = failure(err);
      return { ...result, detail: imported.length ? `${result.detail} (after ${summary()})` : result.detail };
    }
  }

  /** The sales order for one Shopify order, linked to it; or why it cannot be made yet. */
  private async importOrder(ctx: ActionContext, user: RequestUser, connectionId: string, shopId: string, order: ShopifyOrder): Promise<{ soNumber: string } | { problem: string }> {
    if (order.moreLines) return { problem: `it has more than ${LINES_PER_ORDER} lines; enter it by hand, then reset the sync past it` };
    const lines = order.lines.filter((l) => l.sku && l.currentQuantity > 0);
    const left = order.lines.filter((l) => !l.sku && l.currentQuantity > 0);
    const codes = [...new Set(lines.map((l) => l.sku!))];
    const products = await this.deps.prisma.product.findMany({
      where: { productCode: { in: codes }, plants: { some: { shopId, shop: { companyId: ctx.companyId } } } },
      select: { id: true, productCode: true, uom: true },
    });
    const missing = codes.filter((code) => !products.some((p) => p.productCode === code));
    if (missing.length) return { problem: `SKU ${missing.join(', ')} is not a product of this shop` };

    const customerId = await this.customerFor(ctx, user, shopId, order);
    const notes = [`Shopify order ${order.name}`, ...(left.length ? [`left out: ${left.map((l) => `${l.currentQuantity} × ${l.title}`).join(', ')} (no SKU)`] : [])];
    try {
      const salesOrder = (await this.deps.salesOrders.create(user, {
        shopId,
        customerId,
        orderDate: order.createdAt,
        currency: order.currencyCode,
        remarks: notes.join('; ').slice(0, 1000),
        items: lines.map((line) => {
          const product = products.find((p) => p.productCode === line.sku)!;
          return { productId: product.id, quantity: line.currentQuantity, uom: product.uom, ...lineAmounts(line, order.taxesIncluded) };
        }),
        // The same order is never made twice, even by two runs at once.
        idempotencyKey: `shopify-order:${order.id}`,
      } as Parameters<SalesOrdersService['create']>[1])) as { id: string; soNumber: string };
      await this.deps.prisma.integrationLink.upsert({
        where: { connectionId_entity_localId: { connectionId, entity: ORDER_LINK, localId: salesOrder.id } },
        create: { companyId: ctx.companyId, connectionId, entity: ORDER_LINK, localId: salesOrder.id, externalId: order.id, detail: { name: order.name } as Prisma.InputJsonValue },
        update: {},
      });
      return { soNumber: salesOrder.soNumber };
    } catch (err) {
      // Refused by the sales order rules (the plan, a validation): needs a person.
      const response = (err as { getResponse?: () => unknown }).getResponse?.();
      const message = typeof response === 'object' && response && 'message' in response ? String((response as { message: unknown }).message) : (err as Error).message;
      return { problem: message };
    }
  }

  /** The shop's customer with the order's email, else one made for it; SHOPIFY-ONLINE with neither email nor phone. */
  private async customerFor(ctx: ActionContext, user: RequestUser, shopId: string, order: ShopifyOrder): Promise<string> {
    const { prisma } = this.deps;
    const email = (order.customer?.email ?? order.email)?.trim().toLowerCase() || null;
    const phone = (order.customer?.phone ?? order.phone)?.trim() || null;
    if (email) {
      const known = await prisma.customer.findFirst({ where: { shopId, email: { equals: email, mode: 'insensitive' } }, select: { id: true } });
      if (known) return known.id;
    }
    const numericId = (order.customer?.id ?? order.id).split('/').pop();
    const code = email || phone ? `SHOPIFY-${numericId}` : ONLINE_CUSTOMER_CODE;
    const name = [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(' ').trim();
    const row = await prisma.customer.upsert({
      where: { shopId_customerCode: { shopId, customerCode: code } },
      create: {
        shopId,
        customerCode: code,
        customerName: (code === ONLINE_CUSTOMER_CODE ? 'Shopify online customer' : name || email || phone || code).slice(0, 200),
        ...(code === ONLINE_CUSTOMER_CODE ? {} : { email, phone }),
        createdById: user.id,
      },
      update: {},
      select: { id: true },
    });
    return row.id;
  }

  /** The sync's creator as a signed-in user of the company, or null when that user can no longer act for it. */
  private async actingUser(companyId: string, userId: string | null): Promise<RequestUser | null> {
    if (!userId) return null;
    const { prisma } = this.deps;
    const user = await prisma.user.findFirst({ where: { id: userId, isActive: true, deletedAt: null, shop: { companyId } }, include: { role: true } });
    if (!user) return null;
    const shops = await prisma.shop.findMany({ where: { companyId }, select: { id: true } });
    return {
      id: user.id,
      email: user.email,
      role: user.role.name,
      shopId: user.shopId,
      companyId,
      tenantShopIds: shops.map((s) => s.id),
      permissions: await resolveRolePermissions(prisma, companyId, user.role),
    };
  }
}
