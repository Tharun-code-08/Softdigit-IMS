import { DEFAULT_EGRESS_LIMITS, type EgressPolicy } from '@/common/net/safe-egress';
import { ShopifyError, type ShopifyAccess } from './shopify-admin';
import { activateAt, findVariantsBySku, listLocations, productHandle, setOnHand, SHOPIFY_LOCATION_ID, skuQuery, updateVariant, upsertDraftProduct } from './shopify-catalog';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['*.myshopify.com'] };
const access: ShopifyAccess = { storeUrl: 'https://acme.myshopify.com', token: async () => 'shpat_x' };

/** A fake store answering each request with the next data, recording the documents and variables sent. */
function store(...answers: unknown[]) {
  const sent: { query: string; variables: Record<string, unknown> }[] = [];
  const fetch = jest.fn(async (_url: URL, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ data: answers.shift() }), { status: 200 });
  });
  const call = { policy, deps: { resolve: async () => [{ address: '23.227.38.65', family: 4 }], fetch: fetch as never }, purpose: 'test' };
  return { sent, call };
}

describe('Shopify catalog', () => {
  it('finds a variant by its exact SKU: quoted, escaped, and filtered, since the search matches loosely', async () => {
    expect(skuQuery('ELEC-0001')).toBe('sku:"ELEC-0001"');
    expect(skuQuery('A"B\\C')).toBe('sku:"A\\"B\\\\C"');
    const { sent, call } = store({
      productVariants: {
        nodes: [
          { id: 'gid://shopify/ProductVariant/1', sku: 'ELEC-0001', product: { id: 'gid://shopify/Product/9' }, inventoryItem: { id: 'gid://shopify/InventoryItem/5' } },
          { id: 'gid://shopify/ProductVariant/2', sku: 'ELEC-0001-B', product: { id: 'gid://shopify/Product/9' }, inventoryItem: { id: 'gid://shopify/InventoryItem/6' } },
        ],
      },
    });
    expect(await findVariantsBySku(access, 'ELEC-0001', call)).toEqual([
      { variantId: 'gid://shopify/ProductVariant/1', productId: 'gid://shopify/Product/9', inventoryItemId: 'gid://shopify/InventoryItem/5' },
    ]);
    expect(sent[0].variables).toEqual({ query: 'sku:"ELEC-0001"' });
  });

  it('creates a product as a draft by a handle of its own, so a retry finds it', async () => {
    expect(productHandle('ELEC_0001')).toBe('ims-elec-0001');
    const { sent, call } = store({
      productSet: { product: { id: 'gid://shopify/Product/9', variants: { nodes: [{ id: 'gid://shopify/ProductVariant/1', inventoryItem: { id: 'gid://shopify/InventoryItem/5' } }] } }, userErrors: [] },
    });
    const made = await upsertDraftProduct(access, { handle: 'ims-elec-0001', title: 'LED Bulb 9W', vendor: 'Lumen', productType: 'Electricals' }, call);
    expect(made).toEqual({ productId: 'gid://shopify/Product/9', variants: [{ id: 'gid://shopify/ProductVariant/1', inventoryItemId: 'gid://shopify/InventoryItem/5' }] });
    expect(sent[0].query).toContain('productSet(identifier: $identifier, input: $input, synchronous: true)');
    expect(sent[0].variables).toEqual({
      identifier: { handle: 'ims-elec-0001' },
      input: { handle: 'ims-elec-0001', title: 'LED Bulb 9W', status: 'DRAFT', vendor: 'Lumen', productType: 'Electricals' },
    });

    const refused = store({ productSet: { product: null, userErrors: [{ code: 'HANDLE_NOT_UNIQUE', message: 'Handle is taken', field: ['input', 'handle'] }] } });
    await expect(upsertDraftProduct(access, { handle: 'ims-x', title: 'X' }, refused.call)).rejects.toMatchObject({
      retryable: false,
      code: 'HANDLE_NOT_UNIQUE',
      message: 'HANDLE_NOT_UNIQUE: Handle is taken (input.handle)',
    });
  });

  it("updates a variant's price and SKU only, tracking its stock and refusing to oversell when SoftdigitIMS just created it", async () => {
    const updated = store({ productVariantsBulkUpdate: { userErrors: [] } }, { productVariantsBulkUpdate: { userErrors: [] } });
    await expect(updateVariant(access, { productId: 'gid://shopify/Product/9', variantId: 'gid://shopify/ProductVariant/1', price: '199.00', sku: 'ELEC-0001' }, updated.call)).resolves.toBe('updated');
    expect(updated.sent[0].variables).toEqual({ productId: 'gid://shopify/Product/9', variants: [{ id: 'gid://shopify/ProductVariant/1', price: '199.00', inventoryItem: { sku: 'ELEC-0001' } }] });
    await updateVariant(access, { productId: 'p', variantId: 'v', price: '1.00', sku: 'S', created: true }, updated.call);
    expect(updated.sent[1].variables.variants).toEqual([{ id: 'v', price: '1.00', inventoryItem: { sku: 'S', tracked: true }, inventoryPolicy: 'DENY' }]);

    // Gone from Shopify: the caller links it again. Any other refusal is final.
    const gone = store({ productVariantsBulkUpdate: { userErrors: [{ code: 'PRODUCT_VARIANT_DOES_NOT_EXIST', message: 'Product variant does not exist' }] } });
    await expect(updateVariant(access, { productId: 'p', variantId: 'v', price: '1.00', sku: 'S' }, gone.call)).resolves.toBe('missing');
    const bad = store({ productVariantsBulkUpdate: { userErrors: [{ code: 'NEGATIVE_PRICE_VALUE', message: 'Price cannot take a negative value.' }] } });
    await expect(updateVariant(access, { productId: 'p', variantId: 'v', price: '-1.00', sku: 'S' }, bad.call)).rejects.toBeInstanceOf(ShopifyError);
  });

  it('sets the on-hand count with a fresh idempotency key and no compare-and-swap, and activates the item at a location', async () => {
    const { sent, call } = store({ inventorySetQuantities: { userErrors: [] } }, { inventorySetQuantities: { userErrors: [] } }, { inventoryActivate: { userErrors: [] } });
    const update = { inventoryItemId: 'gid://shopify/InventoryItem/5', locationId: 'gid://shopify/Location/7', quantity: 12, reference: 'gid://softdigit-ims/StockSync/c1' };
    await expect(setOnHand(access, update, call)).resolves.toBe('set');
    await setOnHand(access, update, call);
    expect(sent[0].query).toContain('inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey)');
    expect(sent[0].variables.input).toEqual({
      name: 'on_hand',
      reason: 'correction',
      referenceDocumentUri: 'gid://softdigit-ims/StockSync/c1',
      quantities: [{ inventoryItemId: 'gid://shopify/InventoryItem/5', locationId: 'gid://shopify/Location/7', quantity: 12, changeFromQuantity: null }],
    });
    expect(sent[0].variables.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[1].variables.idempotencyKey).not.toBe(sent[0].variables.idempotencyKey);

    await expect(activateAt(access, update.inventoryItemId, update.locationId, call)).resolves.toBeNull();
    expect(sent[2].query).toContain('inventoryActivate(inventoryItemId: $inventoryItemId, locationId: $locationId) @idempotent(key: $idempotencyKey)');
    expect(sent[2].variables).toMatchObject({ inventoryItemId: update.inventoryItemId, locationId: update.locationId });
  });

  it('tells a gone inventory item, a request still running and any other refusal apart', async () => {
    const update = { inventoryItemId: 'i', locationId: 'gid://shopify/Location/7', quantity: 1, reference: 'gid://softdigit-ims/StockSync/c1' };
    const error = (code: string) => store({ inventorySetQuantities: { userErrors: [{ code, message: code.toLowerCase() }] } }).call;
    await expect(setOnHand(access, update, error('INVALID_INVENTORY_ITEM'))).resolves.toBe('missing');
    await expect(setOnHand(access, update, error('IDEMPOTENCY_CONCURRENT_REQUEST'))).rejects.toMatchObject({ retryable: true });
    await expect(setOnHand(access, update, error('INVALID_LOCATION'))).rejects.toMatchObject({ retryable: false, code: 'INVALID_LOCATION' });
  });

  it("lists the store's locations, and knows a location ID", async () => {
    const { call } = store({ locations: { nodes: [{ id: 'gid://shopify/Location/7', name: 'Main warehouse' }] } });
    await expect(listLocations(access, call)).resolves.toEqual([{ id: 'gid://shopify/Location/7', name: 'Main warehouse' }]);
    expect(SHOPIFY_LOCATION_ID.test('gid://shopify/Location/7')).toBe(true);
    for (const bad of ['7', 'gid://shopify/Product/7', 'gid://shopify/Location/x']) expect(SHOPIFY_LOCATION_ID.test(bad)).toBe(false);
  });
});
