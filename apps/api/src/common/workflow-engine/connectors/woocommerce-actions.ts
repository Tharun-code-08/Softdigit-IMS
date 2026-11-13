import { aKind } from '@/common/integrations/connection-kinds';
import { Prisma, SalesOrderStatus } from '@prisma/client';
import { createDraftProduct, findBySku, setStock, updateProduct, type WooProductRef } from '@/common/integrations/woocommerce/woocommerce-catalog';
import { WOO_ORDER_LINK } from '@/common/integrations/woocommerce/woocommerce-orders';
import { WooError, type WooAccess, type WooCall } from '@/common/integrations/woocommerce/woocommerce-rest';
import { EgressBlockedError, egressPolicyFromEnv } from '@/common/net/safe-egress';
import type { Contract } from '../plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '../plugins/action-registry';
import { PRODUCT_LINK, type ShopifyActionDeps } from './shopify-actions';

/** Sync a SoftdigitIMS product to its WooCommerce product or variation: create, link by SKU, or update (#195). */
export const WOO_PRODUCT_ACTION = 'woocommerce.product.sync';
/** Set the stock a WooCommerce store has to sell of a product (#195). */
export const WOO_INVENTORY_ACTION = 'woocommerce.inventory.sync';

/** What a WooCommerce action needs: the same as a Shopify one (the database, the connections, the HTTP client). */
export type WooActionDeps = ShopifyActionDeps;

/** A failure that needs a person: recorded as FAILED, not retried. */
export const wooFinal = (detail: string): ActionResult => ({ performed: false, detail: `woocommerce: ${detail}`, retryable: false });

/** A failure as the runner records it: the store's own errors as classified, a blocked store as BLOCKED, anything else retried. */
export function wooFailure(err: unknown): ActionResult {
  if (err instanceof EgressBlockedError) return { performed: false, detail: `woocommerce: blocked: ${err.message}`, retryable: false };
  if (err instanceof WooError) return { performed: false, detail: `woocommerce: ${err.message}`, retryable: err.retryable };
  // The database, most likely: worth another attempt.
  return { performed: false, detail: `woocommerce: ${(err as Error).message}`, retryable: true };
}

/** The WooCommerce connection a sync's params name, in the run's company, or why there is none. */
export type WooStore = { readonly id: string; readonly name: string; readonly access: WooAccess };

export async function wooStore(connections: WooActionDeps['connections'], name: unknown): Promise<WooStore | { failed: ActionResult }> {
  if (typeof name !== 'string') return { failed: wooFinal('no connection named') };
  const connection = await connections(name);
  if (!connection) return { failed: wooFinal(`no connection named ${name}`) };
  if (connection.kind !== 'WOOCOMMERCE' || !connection.woocommerce) return { failed: wooFinal(`${name} is ${aKind(connection.kind)} connection, not a WooCommerce one`) };
  return { id: connection.id, name, access: connection.woocommerce };
}

/** The REST call settings for a WooCommerce action's run: the egress policy, the HTTP client, the key's purpose. */
export function wooCall(deps: Pick<WooActionDeps, 'policy' | 'http'>, type: string, ctx: ActionContext): WooCall {
  return {
    policy: (deps.policy ?? (() => egressPolicyFromEnv()))(),
    deps: deps.http?.() ?? {},
    purpose: `${type} (sync ${ctx.nodeKey ?? '?'} v${ctx.workflowVersion ?? '?'}, correlation ${ctx.correlationId ?? '-'})`,
  };
}

/** A product's link: the WooCommerce product or variation it is (a variation's parent kept beside it). */
export type WooLink = { readonly id: string; readonly ref: WooProductRef };
type LinkDetail = { parentId: number | null };

/** WooCommerce counts whole units here: fractional stock is rounded down, and never below zero. */
export const wooQuantity = (n: number) => Math.max(0, Math.floor(n));

/** The product's link on the connection, if it has one. */
export async function wooProductLink(prisma: WooActionDeps['prisma'], connectionId: string, productId: string): Promise<WooLink | null> {
  const row = await prisma.integrationLink.findUnique({
    where: { connectionId_entity_localId: { connectionId, entity: PRODUCT_LINK, localId: productId } },
    select: { id: true, externalId: true, detail: true },
  });
  return row ? { id: row.id, ref: { id: Number(row.externalId), parentId: (row.detail as unknown as LinkDetail).parentId ?? null } } : null;
}

/** Links the product to the store's product or variation. A concurrent run that linked it first wins. */
async function saveLink(prisma: WooActionDeps['prisma'], companyId: string, connectionId: string, productId: string, ref: WooProductRef): Promise<WooLink> {
  const detail: LinkDetail = { parentId: ref.parentId };
  const row = await prisma.integrationLink.upsert({
    where: { connectionId_entity_localId: { connectionId, entity: PRODUCT_LINK, localId: productId } },
    create: { companyId, connectionId, entity: PRODUCT_LINK, localId: productId, externalId: String(ref.id), detail: detail as unknown as Prisma.InputJsonValue },
    update: {},
    select: { id: true, externalId: true, detail: true },
  });
  return { id: row.id, ref: { id: Number(row.externalId), parentId: (row.detail as unknown as LinkDetail).parentId ?? null } };
}

const dropLink = (prisma: WooActionDeps['prisma'], link: WooLink) => prisma.integrationLink.deleteMany({ where: { id: link.id } });

/** The product linked by SKU; 'none' when the store has no product or variation with it; a failure when several have it. */
async function adoptBySku(
  prisma: WooActionDeps['prisma'],
  ctx: ActionContext,
  store: WooStore,
  productId: string,
  sku: string,
  call: WooCall,
): Promise<WooLink | 'none' | { failed: ActionResult }> {
  const found = await findBySku(store.access, sku, call);
  if (found.length > 1) return { failed: wooFinal(`SKU ${sku} is on ${found.length} WooCommerce products; make it unique in WooCommerce`) };
  if (!found.length) return 'none';
  return saveLink(prisma, ctx.companyId, store.id, productId, found[0]);
}

/** The product's link on the connection, or one made by SKU; null when the store has no such product, or several have it. */
export async function linkOrFindBySku(
  prisma: WooActionDeps['prisma'],
  ctx: ActionContext,
  store: WooStore,
  product: { readonly id: string; readonly productCode: string },
  call: WooCall,
): Promise<WooLink | null> {
  const link = await wooProductLink(prisma, store.id, product.id);
  if (link) return link;
  const adopted = await adoptBySku(prisma, ctx, store, product.id, product.productCode, call);
  return adopted === 'none' || 'failed' in adopted ? null : adopted;
}

/** The shop whose stock the connection's stock sync sends, when it has one switched on (a store takes one). */
export async function stockSyncShop(prisma: WooActionDeps['prisma'], connectionId: string): Promise<string | null> {
  const sync = await prisma.integrationSync.findFirst({ where: { connectionId, entity: 'stock', enabled: true }, select: { options: true } });
  return ((sync?.options ?? {}) as { shopId?: string }).shopId ?? null;
}

/**
 * What the store may sell of a product: its stock in the shop, less what the open sales orders
 * imported from the store (draft or confirmed) have not shipped yet. WooCommerce takes an order's
 * stock when it is paid, while SoftdigitIMS takes it when the sales order ships, so without this
 * a push would hand back what web orders already took.
 */
export async function availableToSell(
  prisma: WooActionDeps['prisma'],
  ctx: Pick<ActionContext, 'companyId'>,
  connectionId: string,
  shopId: string,
  productId: string,
): Promise<{ stock: number; held: number; available: number }> {
  const row = await prisma.stockSummary.findFirst({ where: { shopId, productId, shop: { companyId: ctx.companyId } }, select: { currentStock: true } });
  const stock = Number(row?.currentStock ?? 0);
  const items = await prisma.salesOrderItem.findMany({
    where: { productId, header: { shopId, status: { in: [SalesOrderStatus.DRAFT, SalesOrderStatus.CONFIRMED] } } },
    select: { soHeaderId: true, quantity: true, shippedQty: true },
  });
  let held = 0;
  if (items.length) {
    const imported = await prisma.integrationLink.findMany({
      where: { connectionId, entity: WOO_ORDER_LINK, localId: { in: [...new Set(items.map((i) => i.soHeaderId))] } },
      select: { localId: true },
    });
    const ids = new Set(imported.map((l) => l.localId));
    held = items.filter((i) => ids.has(i.soHeaderId)).reduce((sum, i) => sum + Math.max(0, Number(i.quantity) - Number(i.shippedQty)), 0);
  }
  return { stock, held, available: wooQuantity(stock - held) };
}

/** Sets the linked product's stock to what the store may sell; a note for the run, or 'missing' when the product is gone. */
async function pushAvailable(prisma: WooActionDeps['prisma'], ctx: ActionContext, store: WooStore, link: WooLink, shopId: string, productId: string, call: WooCall): Promise<string | 'missing'> {
  const { stock, held, available } = await availableToSell(prisma, ctx, store.id, shopId, productId);
  if ((await setStock(store.access, link.ref, available, call)) === 'missing') return 'missing';
  return held > 0 ? `stock ${available} (${stock} in stock, ${held} held by open WooCommerce orders)` : `stock ${available}`;
}

/**
 * After the store's own orders change what it holds (an order imported, an invoice's order made or
 * cancelled), sets the stock of their products again where the connection's stock sync sends the
 * shop's stock, so WooCommerce has what SoftdigitIMS says it may sell. Products not linked yet are
 * linked by SKU; a product the store does not have is left to the product sync.
 */
export async function restockAfterOrders(
  deps: Pick<WooActionDeps, 'prisma'>,
  ctx: ActionContext,
  store: WooStore,
  shopId: string,
  products: readonly { readonly id: string; readonly productCode: string }[],
  call: WooCall,
): Promise<string[]> {
  if ((await stockSyncShop(deps.prisma, store.id)) !== shopId) return [];
  const notes: string[] = [];
  for (const product of products) {
    const link = await linkOrFindBySku(deps.prisma, ctx, store, product, call);
    if (!link) continue;
    const pushed = await pushAvailable(deps.prisma, ctx, store, link, shopId, product.id, call);
    if (pushed === 'missing') await dropLink(deps.prisma, link);
    else notes.push(`${product.productCode} ${pushed}`);
  }
  return notes;
}

/** The run's product, only if it is one of the company's (it has a plant in one of its shops). */
const companyProduct = (prisma: WooActionDeps['prisma'], ctx: ActionContext) =>
  prisma.product.findFirst({
    where: { id: ctx.productId, plants: { some: { shop: { companyId: ctx.companyId } } } },
    select: { id: true, productCode: true, description: true, sellingPrice: true, isActive: true },
  });

/**
 * Products out (#195). SoftdigitIMS owns a linked product's SKU and regular price, and its stock;
 * the merchant owns the rest in WooCommerce (name, description, images, categories, publishing).
 *
 * 1. Linked: update the price and SKU. Deleted or trashed in WooCommerce: link again.
 * 2. Not linked: a product or variation with the product code as SKU is linked to.
 * 3. None: the product is made as a draft simple product for the merchant to review, with the
 *    SKU, the price and managed stock. WooCommerce refuses a second product with that SKU, so a
 *    retry finds it instead of making another.
 *
 * A product newly linked gets its stock at once where the connection's stock sync sends stock, so
 * it does not wait for its next stock change. Inactive products are left alone.
 */
export class WooProductSyncAction implements WorkflowAction {
  readonly type = WOO_PRODUCT_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Create or update the product's WooCommerce product: SKU and price (a product sync, #195).",
    params: { connection: { type: 'string', description: 'Name of a WooCommerce connection', required: true } },
  };

  constructor(private readonly deps: WooActionDeps) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.productId) return wooFinal('no product to sync');
    const store = await wooStore(this.deps.connections, params?.connection);
    if ('failed' in store) return store.failed;
    const { prisma } = this.deps;
    const product = await companyProduct(prisma, ctx);
    if (!product) return wooFinal(`product ${ctx.productId} is not one of this company's`);
    if (!product.isActive) return { performed: true, detail: `woocommerce: ${product.productCode} is inactive; not synced` };
    const sku = product.productCode;
    const price = new Prisma.Decimal(product.sellingPrice).toFixed(2);
    const call = wooCall(this.deps, this.type, ctx);
    try {
      let link = await wooProductLink(prisma, store.id, product.id);
      if (link) {
        if ((await updateProduct(store.access, link.ref, { price, sku }, call)) === 'updated') return { performed: true, detail: `woocommerce: updated ${sku} (price ${price})` };
        // Deleted or trashed in WooCommerce: forget it and link again.
        await dropLink(prisma, link);
        link = null;
      }
      const shopId = await stockSyncShop(prisma, store.id);
      let outcome: string;
      const adopted = await adoptBySku(prisma, ctx, store, product.id, sku, call);
      if (typeof adopted === 'object' && 'failed' in adopted) return adopted.failed;
      if (adopted !== 'none') {
        link = adopted;
        if ((await updateProduct(store.access, link.ref, { price, sku }, call)) === 'missing') {
          await dropLink(prisma, link);
          return { performed: false, detail: `woocommerce: the product with SKU ${sku} disappeared; linking again`, retryable: true };
        }
        outcome = `linked ${sku} to its WooCommerce ${link.ref.parentId ? 'variation' : 'product'} (price ${price})`;
      } else {
        const stock = shopId ? (await availableToSell(prisma, ctx, store.id, shopId, product.id)).available : 0;
        const ref = await createDraftProduct(store.access, { name: product.description, sku, price, stock }, call);
        await saveLink(prisma, ctx.companyId, store.id, product.id, ref);
        return { performed: true, detail: `woocommerce: created ${sku} as a draft (price ${price}${shopId ? `, stock ${stock}` : ''})` };
      }
      if (!shopId) return { performed: true, detail: `woocommerce: ${outcome}` };
      const pushed = await pushAvailable(prisma, ctx, store, link, shopId, product.id, call);
      return { performed: true, detail: `woocommerce: ${outcome}${pushed === 'missing' ? '' : `; ${pushed}`}` };
    } catch (err) {
      return wooFailure(err);
    }
  }
}

/**
 * Stock levels out (#195): what the store may sell of the product, from its stock in the sync's shop
 * (see availableToSell), becomes its WooCommerce stock. A product not linked yet is linked by SKU;
 * one the store does not have waits for the product sync, which sets its stock when it adds it.
 */
export class WooInventorySyncAction implements WorkflowAction {
  readonly type = WOO_INVENTORY_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: 'Set the stock a WooCommerce store has to sell of the product (a stock sync, #195).',
    params: { connection: { type: 'string', description: 'Name of a WooCommerce connection', required: true } },
  };

  constructor(private readonly deps: WooActionDeps) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.productId || !ctx.shopId) return wooFinal('no product and shop to sync');
    const store = await wooStore(this.deps.connections, params?.connection);
    if ('failed' in store) return store.failed;
    const { prisma } = this.deps;
    const product = await companyProduct(prisma, ctx);
    if (!product) return wooFinal(`product ${ctx.productId} is not one of this company's`);
    const call = wooCall(this.deps, this.type, ctx);
    try {
      let link = await wooProductLink(prisma, store.id, product.id);
      if (!link) {
        const adopted = await adoptBySku(prisma, ctx, store, product.id, product.productCode, call);
        if (typeof adopted === 'object' && 'failed' in adopted) return adopted.failed;
        if (adopted === 'none') return wooFinal(`no WooCommerce product has SKU ${product.productCode}: the product sync adds it and sets its stock, or give a product that SKU`);
        link = adopted;
      }
      const pushed = await pushAvailable(prisma, ctx, store, link, ctx.shopId, product.id, call);
      if (pushed === 'missing') {
        await dropLink(prisma, link);
        return { performed: false, detail: `woocommerce: the product with SKU ${product.productCode} is gone; linking again`, retryable: true };
      }
      return { performed: true, detail: `woocommerce: ${pushed} for ${product.productCode}` };
    } catch (err) {
      return wooFailure(err);
    }
  }
}
