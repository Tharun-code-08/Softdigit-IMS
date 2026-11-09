import { WooError, wooRequest, type WooAccess, type WooCall } from './woocommerce-rest';

/**
 * Products and stock out (#195): a SoftdigitIMS product as a WooCommerce
 * product or variation, found by SKU, made as a draft when there is none, and
 * the stock it has to sell.
 */

/** A product or variation the adapter writes to; a variation is reached under its parent. */
export type WooProductRef = { readonly id: number; readonly parentId: number | null };

/** The v3 path of a product, or of a variation under its parent product. */
export const productPath = (ref: WooProductRef) => (ref.parentId ? `/products/${ref.parentId}/variations/${ref.id}` : `/products/${ref.id}`);

/** WooCommerce's answer to an update of a product or variation that no longer exists (woocommerce_rest_product_invalid_id). */
const isGone = (err: unknown) => err instanceof WooError && (err.status === 404 || (err.status === 400 && /_invalid_id$/.test(err.code ?? '')));

type Listed = { id?: unknown; type?: unknown; parent_id?: unknown; sku?: unknown; status?: unknown };

/**
 * The store's products and variations with this SKU. WooCommerce searches variations too when
 * asked for a SKU, and reads the filter as a comma-separated list, so the SKU is matched here, as
 * WooCommerce compares SKUs: without regard to case. Trashed products are not counted.
 */
export async function findBySku(access: WooAccess, sku: string, call: WooCall): Promise<WooProductRef[]> {
  const { data } = await wooRequest<unknown>(access, 'GET', '/products', { query: { sku, per_page: 10, _fields: ['id', 'type', 'parent_id', 'sku', 'status'] } }, call);
  if (!Array.isArray(data)) throw new WooError('the store did not answer a list of products', false);
  return (data as Listed[])
    .filter((p) => typeof p.id === 'number' && typeof p.sku === 'string' && p.sku.toLowerCase() === sku.toLowerCase() && p.status !== 'trash')
    .map((p) => ({ id: p.id as number, parentId: p.type === 'variation' && typeof p.parent_id === 'number' && p.parent_id > 0 ? p.parent_id : null }));
}

/** Sets a linked product's price and SKU. 'missing' when it was deleted or trashed in WooCommerce. */
export async function updateProduct(access: WooAccess, ref: WooProductRef, fields: { readonly price: string; readonly sku: string }, call: WooCall): Promise<'updated' | 'missing'> {
  try {
    const { data } = await wooRequest<{ status?: unknown }>(access, 'POST', productPath(ref), { body: { regular_price: fields.price, sku: fields.sku } }, call);
    return data?.status === 'trash' ? 'missing' : 'updated';
  } catch (err) {
    if (isGone(err)) return 'missing';
    throw err;
  }
}

/**
 * Makes the product as a draft, for the merchant to review and publish: a simple product with the
 * SKU, the price and managed stock, no backorders. WooCommerce refuses a second product with the
 * same SKU, so a retry after a lost answer finds this one instead of making another.
 */
export async function createDraftProduct(
  access: WooAccess,
  product: { readonly name: string; readonly sku: string; readonly price: string; readonly stock: number },
  call: WooCall,
): Promise<WooProductRef> {
  const { data } = await wooRequest<{ id?: unknown }>(
    access,
    'POST',
    '/products',
    { body: { name: product.name, type: 'simple', status: 'draft', sku: product.sku, regular_price: product.price, manage_stock: true, stock_quantity: product.stock, backorders: 'no' } },
    call,
  );
  if (typeof data?.id !== 'number') throw new WooError('the store did not answer with the new product', false);
  return { id: data.id, parentId: null };
}

/** Sets the stock WooCommerce has to sell, and has it manage the product's stock. 'missing' when the product is gone. */
export async function setStock(access: WooAccess, ref: WooProductRef, quantity: number, call: WooCall): Promise<'set' | 'missing'> {
  try {
    const { data } = await wooRequest<{ status?: unknown }>(access, 'POST', productPath(ref), { body: { manage_stock: true, stock_quantity: quantity } }, call);
    return data?.status === 'trash' ? 'missing' : 'set';
  } catch (err) {
    if (isGone(err)) return 'missing';
    throw err;
  }
}
