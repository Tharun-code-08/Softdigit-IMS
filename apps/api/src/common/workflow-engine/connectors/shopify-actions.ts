import { aKind } from '@/common/integrations/connection-kinds';
import { Prisma } from '@prisma/client';
import { activateAt, findVariantsBySku, productHandle, setOnHand, updateVariant, upsertDraftProduct, type ShopifyVariantRef } from '@/common/integrations/shopify/shopify-catalog';
import { ShopifyError, type ShopifyAccess, type ShopifyCall } from '@/common/integrations/shopify/shopify-admin';
import { EgressBlockedError, egressPolicyFromEnv, type EgressPolicy, type SafePostDeps } from '@/common/net/safe-egress';
import type { ConnectionTarget } from '@/modules/integrations/connections.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { Contract } from '../plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '../plugins/action-registry';

/** Sync a SoftdigitIMS product to its Shopify variant: create, link by SKU, or update (#195). */
export const SHOPIFY_PRODUCT_ACTION = 'shopify.product.sync';
/** Set a product's on-hand stock at a Shopify location (#195). */
export const SHOPIFY_INVENTORY_ACTION = 'shopify.inventory.sync';
/** The link entity a product's Shopify variant is stored under. */
export const PRODUCT_LINK = 'product';

/** What a product link keeps beside the variant (its externalId). */
type LinkDetail = { productId: string; inventoryItemId: string; activeAt?: string[] };
type Link = { id: string; externalId: string; detail: LinkDetail };

export type ShopifyActionDeps = {
  readonly prisma: PrismaService;
  /** A connection by name, in the run's company (ConnectionsService.lookup). */
  readonly connections: (name: string) => Promise<ConnectionTarget | null>;
  readonly policy?: () => EgressPolicy;
  /** The HTTP client and DNS, for tests: ConnectionsService.deps, shared with token requests. */
  readonly http?: () => SafePostDeps;
};

/** A failure that needs a person: recorded as FAILED, not retried. */
export const final = (detail: string): ActionResult => ({ performed: false, detail: `shopify: ${detail}`, retryable: false });

/** A failure as the runner records it: Shopify's own errors as classified, a blocked store as BLOCKED, anything else retried. */
export function failure(err: unknown): ActionResult {
  if (err instanceof EgressBlockedError) return { performed: false, detail: `shopify: blocked: ${err.message}`, retryable: false };
  if (err instanceof ShopifyError) return { performed: false, detail: `shopify: ${err.message}`, retryable: err.retryable };
  // The database, most likely: worth another attempt.
  return { performed: false, detail: `shopify: ${(err as Error).message}`, retryable: true };
}

/** The Shopify connection a sync's params name, in the run's company, or why there is none. */
export async function shopifyStore(
  connections: ShopifyActionDeps['connections'],
  name: unknown,
): Promise<{ id: string; access: ShopifyAccess } | { failed: ActionResult }> {
  if (typeof name !== 'string') return { failed: final('no connection named') };
  const connection = await connections(name);
  if (!connection) return { failed: final(`no connection named ${name}`) };
  if (connection.kind !== 'SHOPIFY' || !connection.shopify) return { failed: final(`${name} is ${aKind(connection.kind)} connection, not a Shopify one`) };
  return { id: connection.id, access: connection.shopify };
}

/** The GraphQL call settings for a Shopify action's run: the egress policy, the HTTP client, the token's purpose. */
export function shopifyCall(deps: Pick<ShopifyActionDeps, 'policy' | 'http'>, type: string, ctx: ActionContext): ShopifyCall {
  return {
    policy: (deps.policy ?? (() => egressPolicyFromEnv()))(),
    deps: deps.http?.() ?? {},
    purpose: `${type} (sync ${ctx.nodeKey ?? '?'} v${ctx.workflowVersion ?? '?'}, correlation ${ctx.correlationId ?? '-'})`,
  };
}

/** Shopify counts whole units: fractional stock is rounded down, and never below zero. */
export const shopifyQuantity = (stock: Prisma.Decimal | number | null | undefined) => Math.max(0, Math.floor(Number(stock ?? 0)));

/** The pieces both actions share: the store, the product, its link, its stock. */
abstract class ShopifySyncAction implements WorkflowAction {
  abstract readonly type: string;
  abstract readonly contract: Contract;
  readonly executable = true;

  constructor(protected readonly deps: ShopifyActionDeps) {}

  abstract execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult>;

  protected call(ctx: ActionContext): ShopifyCall {
    return shopifyCall(this.deps, this.type, ctx);
  }

  protected store(name: unknown) {
    return shopifyStore(this.deps.connections, name);
  }

  /** The run's product, only if it is one of the company's (it has a plant in one of its shops). */
  protected product(ctx: ActionContext) {
    return this.deps.prisma.product.findFirst({
      where: { id: ctx.productId, plants: { some: { shop: { companyId: ctx.companyId } } } },
      select: { id: true, productCode: true, description: true, sellingPrice: true, isActive: true, category: true, brand: true },
    });
  }

  protected async link(connectionId: string, productId: string): Promise<Link | null> {
    const row = await this.deps.prisma.integrationLink.findUnique({
      where: { connectionId_entity_localId: { connectionId, entity: PRODUCT_LINK, localId: productId } },
      select: { id: true, externalId: true, detail: true },
    });
    return row ? { id: row.id, externalId: row.externalId, detail: row.detail as unknown as LinkDetail } : null;
  }

  /** Links the product to the variant. A concurrent run that linked it first wins. */
  protected async saveLink(ctx: ActionContext, connectionId: string, productId: string, variant: ShopifyVariantRef): Promise<Link> {
    const detail: LinkDetail = { productId: variant.productId, inventoryItemId: variant.inventoryItemId, activeAt: [] };
    const row = await this.deps.prisma.integrationLink.upsert({
      where: { connectionId_entity_localId: { connectionId, entity: PRODUCT_LINK, localId: productId } },
      create: { companyId: ctx.companyId, connectionId, entity: PRODUCT_LINK, localId: productId, externalId: variant.variantId, detail: detail as unknown as Prisma.InputJsonValue },
      update: {},
      select: { id: true, externalId: true, detail: true },
    });
    return { id: row.id, externalId: row.externalId, detail: row.detail as unknown as LinkDetail };
  }

  protected async dropLink(link: Link): Promise<void> {
    await this.deps.prisma.integrationLink.deleteMany({ where: { id: link.id } });
  }

  /** The product's stock in the shop, in whole units. No stock row means none. */
  protected async stock(ctx: ActionContext, shopId: string, productId: string): Promise<number> {
    const row = await this.deps.prisma.stockSummary.findFirst({
      where: { shopId, productId, shop: { companyId: ctx.companyId } },
      select: { currentStock: true },
    });
    return shopifyQuantity(row?.currentStock);
  }

  /**
   * Sets the linked item's on-hand stock at the location, then activates it there once:
   * the locations it was activated at are kept on the link. 'missing' when the item is gone.
   */
  protected async pushStock(ctx: ActionContext, link: Link, access: ShopifyAccess, locationId: string, quantity: number, call: ShopifyCall): Promise<'set' | 'missing' | string> {
    const reference = `gid://softdigit-ims/StockSync/${ctx.correlationId ?? link.id}`;
    if ((await setOnHand(access, { inventoryItemId: link.detail.inventoryItemId, locationId, quantity, reference }, call)) === 'missing') return 'missing';
    if (link.detail.activeAt?.includes(locationId)) return 'set';
    const refusal = await activateAt(access, link.detail.inventoryItemId, locationId, call);
    // Not fatal: the quantity is stored, and the next push tries again.
    if (refusal) return `set, but not activated at the location: ${refusal}`;
    const activeAt = [...(link.detail.activeAt ?? []), locationId];
    await this.deps.prisma.integrationLink.update({ where: { id: link.id }, data: { detail: { ...link.detail, activeAt } as unknown as Prisma.InputJsonValue } });
    link.detail.activeAt = activeAt;
    return 'set';
  }

  /** The product's variant by SKU, linked; or why it cannot be. */
  protected async adopt(ctx: ActionContext, connectionId: string, productId: string, sku: string, access: ShopifyAccess, call: ShopifyCall): Promise<Link | 'none' | { failed: ActionResult }> {
    const found = await findVariantsBySku(access, sku, call);
    if (found.length > 1) return { failed: final(`SKU ${sku} is on ${found.length} Shopify variants; make it unique in Shopify`) };
    if (!found.length) return 'none';
    return this.saveLink(ctx, connectionId, productId, found[0]);
  }
}

/**
 * Products out (#195). SoftdigitIMS owns a linked variant's SKU and price; the
 * merchant owns the rest in Shopify (title, description, images, publishing).
 *
 * 1. Linked: update the variant's price and SKU. Gone from Shopify: link again.
 * 2. Not linked: a variant with the product code as SKU is linked to.
 * 3. None: the product is created as a draft for the merchant to review, as a
 *    single variant with the SKU, the price, and tracked stock. Its handle is
 *    ims-{code}, so a retry finds it instead of making another.
 *
 * A product newly linked gets its stock at once wherever the connection's
 * stock syncs set stock, so it does not wait for its next stock change.
 * Inactive products are left alone.
 */
export class ShopifyProductSyncAction extends ShopifySyncAction {
  readonly type = SHOPIFY_PRODUCT_ACTION;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Create or update the product's Shopify variant: SKU and price (a product sync, #195).",
    params: { connection: { type: 'string', description: 'Name of a Shopify connection', required: true } },
  };

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.productId) return final('no product to sync');
    const store = await this.store(params?.connection);
    if ('failed' in store) return store.failed;
    const product = await this.product(ctx);
    if (!product) return final(`product ${ctx.productId} is not one of this company's`);
    if (!product.isActive) return { performed: true, detail: `shopify: ${product.productCode} is inactive; not synced` };
    const sku = product.productCode;
    const price = new Prisma.Decimal(product.sellingPrice).toFixed(2);
    const call = this.call(ctx);
    try {
      let link = await this.link(store.id, product.id);
      if (link) {
        const updated = await updateVariant(store.access, { productId: link.detail.productId, variantId: link.externalId, price, sku }, call);
        if (updated === 'updated') return { performed: true, detail: `shopify: updated ${sku} (price ${price})` };
        // Deleted in Shopify: forget it and link again.
        await this.dropLink(link);
        link = null;
      }
      let outcome: string;
      const adopted = await this.adopt(ctx, store.id, product.id, sku, store.access, call);
      if (typeof adopted === 'object' && 'failed' in adopted) return adopted.failed;
      if (adopted !== 'none') {
        link = adopted;
        if ((await updateVariant(store.access, { productId: link.detail.productId, variantId: link.externalId, price, sku }, call)) === 'missing') {
          await this.dropLink(link);
          return { performed: false, detail: `shopify: the variant with SKU ${sku} disappeared; linking again`, retryable: true };
        }
        outcome = `linked ${sku} to its Shopify variant (price ${price})`;
      } else {
        const made = await upsertDraftProduct(store.access, { handle: productHandle(sku), title: product.description, vendor: product.brand, productType: product.category }, call);
        if (made.variants.length !== 1) return final(`the Shopify product ${productHandle(sku)} has ${made.variants.length} variants; give the right one SKU ${sku}`);
        const variant = { variantId: made.variants[0].id, productId: made.productId, inventoryItemId: made.variants[0].inventoryItemId };
        await updateVariant(store.access, { productId: variant.productId, variantId: variant.variantId, price, sku, created: true }, call);
        link = await this.saveLink(ctx, store.id, product.id, variant);
        outcome = `created ${sku} as a draft (price ${price})`;
      }
      return { performed: true, detail: `shopify: ${outcome}${await this.stockEverywhere(ctx, store, link, product.id, call)}` };
    } catch (err) {
      return failure(err);
    }
  }

  /** Sets the newly linked product's stock at each location the connection's stock syncs set. */
  private async stockEverywhere(ctx: ActionContext, store: { id: string; access: ShopifyAccess }, link: Link, productId: string, call: ShopifyCall): Promise<string> {
    const syncs = await this.deps.prisma.integrationSync.findMany({ where: { connectionId: store.id, entity: 'stock', enabled: true }, select: { options: true } });
    const notes: string[] = [];
    for (const sync of syncs) {
      const { shopId, locationId } = (sync.options ?? {}) as { shopId?: string; locationId?: string };
      if (!shopId || !locationId) continue;
      const quantity = await this.stock(ctx, shopId, productId);
      const pushed = await this.pushStock(ctx, link, store.access, locationId, quantity, call);
      notes.push(pushed === 'set' ? `on hand ${quantity} at ${locationId}` : pushed === 'missing' ? `not stocked at ${locationId}: the item is gone` : pushed);
    }
    return notes.length ? `; ${notes.join('; ')}` : '';
  }
}

/**
 * Stock levels out (#195): the product's stock in the sync's shop becomes the
 * on-hand quantity of its Shopify variant at the sync's location. A product
 * not linked yet is linked by SKU; one with no Shopify variant waits for the
 * product sync, which sets its stock when it adds it.
 */
export class ShopifyInventorySyncAction extends ShopifySyncAction {
  readonly type = SHOPIFY_INVENTORY_ACTION;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Set the product's on-hand stock at a Shopify location (a stock sync, #195).",
    params: {
      connection: { type: 'string', description: 'Name of a Shopify connection', required: true },
      locationId: { type: 'string', description: 'The Shopify location, gid://shopify/Location/…', required: true },
    },
  };

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.productId || !ctx.shopId) return final('no product and shop to sync');
    if (typeof params?.locationId !== 'string') return final('no location named');
    const store = await this.store(params.connection);
    if ('failed' in store) return store.failed;
    const product = await this.product(ctx);
    if (!product) return final(`product ${ctx.productId} is not one of this company's`);
    const call = this.call(ctx);
    try {
      let link = await this.link(store.id, product.id);
      if (!link) {
        const adopted = await this.adopt(ctx, store.id, product.id, product.productCode, store.access, call);
        if (typeof adopted === 'object' && 'failed' in adopted) return adopted.failed;
        if (adopted === 'none') return final(`no Shopify variant has SKU ${product.productCode}: the product sync adds it and sets its stock, or give a variant that SKU`);
        link = adopted;
      }
      const quantity = await this.stock(ctx, ctx.shopId, product.id);
      const pushed = await this.pushStock(ctx, link, store.access, params.locationId, quantity, call);
      if (pushed === 'missing') {
        await this.dropLink(link);
        return { performed: false, detail: `shopify: the inventory item of ${product.productCode} is gone; linking again`, retryable: true };
      }
      return { performed: true, detail: `shopify: on hand ${quantity} for ${product.productCode} at ${params.locationId}${pushed === 'set' ? '' : ` (${pushed})`}` };
    } catch (err) {
      return failure(err);
    }
  }
}
