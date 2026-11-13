import { randomUUID } from 'crypto';
import { ShopifyError, shopifyGraphql, userErrorsDetail, type ShopifyAccess, type ShopifyCall, type ShopifyUserError } from './shopify-admin';

/**
 * The catalog side of the Shopify adapter (#195): find a variant by SKU,
 * create a draft product, update a variant, and set stock at a location. Each
 * document is written against SHOPIFY_API_VERSION's schema.
 */

/** A Shopify variant, as a SoftdigitIMS product is linked to it. */
export type ShopifyVariantRef = {
  readonly variantId: string;
  readonly productId: string;
  readonly inventoryItemId: string;
};

/** One mutation's userErrors as a final ShopifyError, carrying the first error's code. */
function refused(errors: readonly ShopifyUserError[]): ShopifyError {
  return new ShopifyError(userErrorsDetail(errors) ?? 'Shopify refused the change', false, errors[0]?.code ?? undefined);
}

/** The search term for one exact SKU: quoted, with Shopify's special characters escaped. */
export const skuQuery = (sku: string) => `sku:"${sku.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

/** The handle a product SoftdigitIMS creates gets: a retry finds the same product instead of making another. */
export const productHandle = (productCode: string) =>
  `ims-${productCode
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')}`.slice(0, 255);

const VARIANTS_BY_SKU = `query VariantsBySku($query: String!) {
  productVariants(first: 5, query: $query) { nodes { id sku product { id } inventoryItem { id } } }
}`;

/** The variants whose SKU is exactly `sku`. Shopify's search matches loosely, so only an exact SKU counts. */
export async function findVariantsBySku(access: ShopifyAccess, sku: string, call: ShopifyCall): Promise<ShopifyVariantRef[]> {
  type Answer = { productVariants: { nodes: { id: string; sku: string | null; product: { id: string }; inventoryItem: { id: string } }[] } };
  const data = await shopifyGraphql<Answer>(access, VARIANTS_BY_SKU, { query: skuQuery(sku) }, call);
  return data.productVariants.nodes.filter((v) => v.sku === sku).map((v) => ({ variantId: v.id, productId: v.product.id, inventoryItemId: v.inventoryItem.id }));
}

const UPSERT_DRAFT_PRODUCT = `mutation UpsertDraftProduct($identifier: ProductSetIdentifiers, $input: ProductSetInput!) {
  productSet(identifier: $identifier, input: $input, synchronous: true) {
    product { id variants(first: 2) { nodes { id inventoryItem { id } } } }
    userErrors { field message code }
  }
}`;

export type DraftProduct = { readonly handle: string; readonly title: string; readonly vendor?: string | null; readonly productType?: string | null };

/**
 * Creates the product as a draft, for the merchant to review and publish, or
 * finds the one this handle already names. Without options, Shopify gives it
 * its one standalone variant.
 */
export async function upsertDraftProduct(
  access: ShopifyAccess,
  product: DraftProduct,
  call: ShopifyCall,
): Promise<{ productId: string; variants: { id: string; inventoryItemId: string }[] }> {
  type Answer = {
    productSet: { product: { id: string; variants: { nodes: { id: string; inventoryItem: { id: string } }[] } } | null; userErrors: ShopifyUserError[] };
  };
  const input = {
    handle: product.handle,
    title: product.title,
    status: 'DRAFT',
    ...(product.vendor ? { vendor: product.vendor } : {}),
    ...(product.productType ? { productType: product.productType } : {}),
  };
  const data = await shopifyGraphql<Answer>(access, UPSERT_DRAFT_PRODUCT, { identifier: { handle: product.handle }, input }, call);
  const { product: made, userErrors } = data.productSet;
  if (userErrors.length || !made) throw refused(userErrors);
  return { productId: made.id, variants: made.variants.nodes.map((v) => ({ id: v.id, inventoryItemId: v.inventoryItem.id })) };
}

const UPDATE_VARIANT = `mutation UpdateVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id }
    userErrors { field message code }
  }
}`;

export type VariantUpdate = {
  readonly productId: string;
  readonly variantId: string;
  /** A decimal string, in the store's currency. */
  readonly price: string;
  readonly sku: string;
  /** A variant SoftdigitIMS just created: its stock is tracked, and not sold when out of stock. */
  readonly created?: boolean;
};

/**
 * Sets the variant's price and SKU, which SoftdigitIMS owns. Everything else
 * stays the merchant's. 'missing' when the product or variant is gone from
 * Shopify, so the caller can link it again.
 */
export async function updateVariant(access: ShopifyAccess, update: VariantUpdate, call: ShopifyCall): Promise<'updated' | 'missing'> {
  type Answer = { productVariantsBulkUpdate: { userErrors: ShopifyUserError[] } };
  const variant = {
    id: update.variantId,
    price: update.price,
    inventoryItem: { sku: update.sku, ...(update.created ? { tracked: true } : {}) },
    ...(update.created ? { inventoryPolicy: 'DENY' } : {}),
  };
  const data = await shopifyGraphql<Answer>(access, UPDATE_VARIANT, { productId: update.productId, variants: [variant] }, call);
  const errors = data.productVariantsBulkUpdate.userErrors;
  if (errors.some((e) => e.code === 'PRODUCT_DOES_NOT_EXIST' || e.code === 'PRODUCT_VARIANT_DOES_NOT_EXIST')) return 'missing';
  if (errors.length) throw refused(errors);
  return 'updated';
}

const SET_ON_HAND = `mutation SetOnHand($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
    inventoryAdjustmentGroup { id }
    userErrors { field message code }
  }
}`;

export type OnHandUpdate = {
  readonly inventoryItemId: string;
  readonly locationId: string;
  readonly quantity: number;
  /** Shown in the merchant's inventory history: which SoftdigitIMS run set it. */
  readonly reference: string;
};

/**
 * Sets the item's on-hand quantity at the location: the physical count,
 * SoftdigitIMS's stock. Shopify works out what is available from it, net of
 * unfulfilled orders, so a push never hands back units an online order took.
 * SoftdigitIMS is the source of truth for the count, so the compare-and-swap
 * check is skipped (changeFromQuantity: null), as Shopify's reference allows.
 * 'missing' when the inventory item is gone.
 */
export async function setOnHand(access: ShopifyAccess, update: OnHandUpdate, call: ShopifyCall): Promise<'set' | 'missing'> {
  type Answer = { inventorySetQuantities: { userErrors: ShopifyUserError[] } };
  const input = {
    name: 'on_hand',
    reason: 'correction',
    referenceDocumentUri: update.reference,
    quantities: [{ inventoryItemId: update.inventoryItemId, locationId: update.locationId, quantity: update.quantity, changeFromQuantity: null }],
  };
  // A fresh key for each request: setting the same absolute quantity twice changes nothing,
  // and Shopify refuses a key whose earlier attempt failed (IDEMPOTENCY_PREVIOUS_ATTEMPT_FAILED).
  const data = await shopifyGraphql<Answer>(access, SET_ON_HAND, { input, idempotencyKey: randomUUID() }, call);
  const errors = data.inventorySetQuantities.userErrors;
  if (errors.some((e) => e.code === 'INVALID_INVENTORY_ITEM')) return 'missing';
  if (errors.some((e) => e.code === 'IDEMPOTENCY_CONCURRENT_REQUEST')) throw new ShopifyError(userErrorsDetail(errors)!, true, 'IDEMPOTENCY_CONCURRENT_REQUEST');
  if (errors.length) throw refused(errors);
  return 'set';
}

const ACTIVATE = `mutation Activate($inventoryItemId: ID!, $locationId: ID!, $idempotencyKey: String!) {
  inventoryActivate(inventoryItemId: $inventoryItemId, locationId: $locationId) @idempotent(key: $idempotencyKey) {
    inventoryLevel { id }
    userErrors { field message }
  }
}`;

/**
 * Makes the item sellable at the location. Since 2026-04, setting a quantity
 * where an item is not stocked keeps it on an inactive level; activating
 * without quantities keeps them. Returns Shopify's refusal, or null.
 */
export async function activateAt(access: ShopifyAccess, inventoryItemId: string, locationId: string, call: ShopifyCall): Promise<string | null> {
  type Answer = { inventoryActivate: { userErrors: ShopifyUserError[] } };
  const data = await shopifyGraphql<Answer>(access, ACTIVATE, { inventoryItemId, locationId, idempotencyKey: randomUUID() }, call);
  return userErrorsDetail(data.inventoryActivate.userErrors);
}

const LOCATIONS = `query Locations { locations(first: 50) { nodes { id name } } }`;

/** The store's active locations, for mapping a SoftdigitIMS shop to one. */
export async function listLocations(access: ShopifyAccess, call: ShopifyCall): Promise<{ id: string; name: string }[]> {
  const data = await shopifyGraphql<{ locations: { nodes: { id: string; name: string }[] } }>(access, LOCATIONS, {}, call);
  return data.locations.nodes;
}

/** A Shopify location ID, as a stock sync names one. */
export const SHOPIFY_LOCATION_ID = /^gid:\/\/shopify\/Location\/\d{1,20}$/;
