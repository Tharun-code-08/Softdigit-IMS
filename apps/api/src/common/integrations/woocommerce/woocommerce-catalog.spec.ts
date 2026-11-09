import { DEFAULT_EGRESS_LIMITS, type EgressPolicy } from '@/common/net/safe-egress';
import { createDraftProduct, findBySku, productPath, setStock, updateProduct } from './woocommerce-catalog';
import type { WooAccess } from './woocommerce-rest';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['shop.example.com'] };
const access: WooAccess = { storeUrl: 'https://shop.example.com', credentials: async () => ({ key: 'ck_1', secret: 'cs_2' }) };

function setup(status: number, body: unknown) {
  const fetch = jest.fn(async (_url: unknown, _init?: unknown) => new Response(JSON.stringify(body), { status }));
  return { fetch, call: { policy, deps: { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }, purpose: 'test' } };
}

describe('WooCommerce catalog', () => {
  it('finds products and variations with exactly the SKU, as WooCommerce compares it, leaving out the trash', async () => {
    const t = setup(200, [
      { id: 1, type: 'simple', parent_id: 0, sku: 'A-1', status: 'publish' },
      { id: 2, type: 'variation', parent_id: 9, sku: 'a-1', status: 'publish' },
      // The sku filter is a comma-separated list: "A-1,B" also brings B.
      { id: 3, type: 'simple', parent_id: 0, sku: 'B', status: 'publish' },
      { id: 4, type: 'simple', parent_id: 0, sku: 'A-1', status: 'trash' },
    ]);
    await expect(findBySku(access, 'A-1', t.call)).resolves.toEqual([
      { id: 1, parentId: null },
      { id: 2, parentId: 9 },
    ]);
    expect(Object.fromEntries(new URL(String(t.fetch.mock.calls[0][0])).searchParams)).toEqual({ sku: 'A-1', per_page: '10', _fields: 'id,type,parent_id,sku,status' });
    await expect(findBySku(access, 'A-1', setup(200, { not: 'a list' }).call)).rejects.toThrow(/list of products/);
  });

  it('writes a variation under its parent, and tells a product that is gone from one that is not', async () => {
    expect(productPath({ id: 7, parentId: null })).toBe('/products/7');
    expect(productPath({ id: 7, parentId: 3 })).toBe('/products/3/variations/7');
    const invalid = { code: 'woocommerce_rest_product_variation_invalid_id', message: 'Invalid ID.', data: { status: 400 } };
    await expect(updateProduct(access, { id: 7, parentId: 3 }, { price: '1.00', sku: 'A' }, setup(400, invalid).call)).resolves.toBe('missing');
    await expect(setStock(access, { id: 7, parentId: null }, 5, setup(404, { code: 'rest_no_route' }).call)).resolves.toBe('missing');
    await expect(setStock(access, { id: 7, parentId: null }, 5, setup(200, { id: 7, status: 'trash' }).call)).resolves.toBe('missing');
    // Another refusal is the store's to explain, not a missing product.
    await expect(updateProduct(access, { id: 7, parentId: null }, { price: '1.00', sku: 'A' }, setup(400, { code: 'product_invalid_sku', message: 'Invalid or duplicated SKU.' }).call)).rejects.toMatchObject({
      message: 'product_invalid_sku: Invalid or duplicated SKU.',
      retryable: false,
    });
  });

  it('makes a draft simple product and returns it, refusing an answer without its id', async () => {
    const t = setup(201, { id: 90, status: 'draft' });
    await expect(createDraftProduct(access, { name: 'LED Bulb', sku: 'A', price: '9.50', stock: 4 }, t.call)).resolves.toEqual({ id: 90, parentId: null });
    expect(JSON.parse((t.fetch.mock.calls[0][1] as { body: string }).body)).toEqual({
      name: 'LED Bulb',
      type: 'simple',
      status: 'draft',
      sku: 'A',
      regular_price: '9.50',
      manage_stock: true,
      stock_quantity: 4,
      backorders: 'no',
    });
    await expect(createDraftProduct(access, { name: 'x', sku: 'A', price: '1', stock: 0 }, setup(200, {}).call)).rejects.toThrow(/new product/);
  });
});
