import { ADD_PRODUCT_FLOW_JSON } from './add-product.flow';
import { AddProductFormService, type ProductOffer } from './add-product-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const owner = (over: Record<string, unknown> = {}) => ({ id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['product:write'], ...over }) as never;

const warehouses = [
  { id: 's1', shopName: 'Main warehouse' },
  { id: 's2', shopName: 'Shop floor' },
];
const locations = [
  { id: 'l1', shopId: 's1', code: 'A', name: 'Rack A' },
  { id: 'l2', shopId: 's1', code: 'B', name: null },
  { id: 'l3', shopId: 's2', code: 'S', name: 'Counter' },
];

function build(options: { flowId?: string | null; mode?: string; missing?: string | null; moduleOn?: boolean; shops?: unknown[]; locs?: unknown[]; categories?: Array<{ name: string }>; uoms?: unknown[] } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_ADD_PRODUCT_ID: options.flowId === null ? undefined : (options.flowId ?? '1234567890'), WHATSAPP_FLOWS_MODE: options.mode };
  const prisma = {
    uom: { findMany: jest.fn().mockResolvedValue(options.uoms ?? [{ code: 'NOS', name: 'Numbers' }, { code: 'PKT', name: 'Packet' }]) },
    shop: { findMany: jest.fn().mockResolvedValue(options.shops ?? warehouses) },
    storageLocation: { findMany: jest.fn().mockResolvedValue(options.locs ?? locations) },
  };
  const categories = { list: jest.fn().mockResolvedValue(options.categories ?? [{ name: 'General' }, { name: 'Rice & Grains' }]) };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-1', sessionId: 'sess-1', expiresAt: new Date() }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'product:write' }) };
  const missingPermission = jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new AddProductFormService(prisma as never, categories as never, sessions as never, modules as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, prisma, categories, sessions, modules, missingPermission };
}

afterEach(() => jest.restoreAllMocks());

describe('AddProductFormService.open', () => {
  it('is not offered until its Flow id is set', async () => {
    const h = build({ flowId: null });
    expect(h.service.isAvailable('c1')).toBe(false);
    await expect(h.service.open(link, owner(), 'conv1')).resolves.toBeNull();
    expect(h.sessions.open).not.toHaveBeenCalled();
    expect(h.prisma.shop.findMany).not.toHaveBeenCalled();
  });

  it('is not offered to someone who may not add products, or when the products module is off, or with no warehouse', async () => {
    await expect(build({ missing: 'product:write' }).service.open(link, owner(), 'c')).resolves.toBeNull();
    await expect(build({ moduleOn: false }).service.open(link, owner(), 'c')).resolves.toBeNull();
    await expect(build({ shops: [] }).service.open(link, owner(), 'c')).resolves.toBeNull();
  });

  it('sends the form with the company’s lists, a fresh token, and starts a session that remembers what was offered', async () => {
    const h = build();
    const reply = await h.service.open(link, owner(), 'conv1', { name: 'Premium Basmati Rice 5kg', category: 'rice & grains', sellingPrice: 450, purchasePrice: 380 });
    expect(reply).toMatchObject({ body: expect.stringContaining('short form'), flow: { flowKey: 'add_product', flowId: '1234567890', token: 'tok-1', cta: 'Add product', screen: 'ADD_PRODUCT', mode: 'published' } });
    const data = reply!.flow!.data as Record<string, unknown>;
    expect(data).toMatchObject({ init_name: 'Premium Basmati Rice 5kg', init_category: 'Rice & Grains', init_selling: '450', init_purchase: '380', init_unit: 'NOS', init_warehouse: 's1' });
    expect(data.categories).toEqual([{ id: 'General', title: 'General' }, { id: 'Rice & Grains', title: 'Rice & Grains' }]);
    expect(h.sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'add_product', context: expect.objectContaining({ warehouses: ['s1', 's2'], locations: ['l1', 'l2', 'l3'], categories: ['General', 'Rice & Grains'], units: ['NOS', 'PKT'] }) });
  });

  it('can open the unpublished version for testing', async () => {
    const reply = await build({ mode: 'draft' }).service.open(link, owner(), 'c');
    expect(reply!.flow!.mode).toBe('draft');
  });

  it('reads only the shops the person may act in', async () => {
    const h = build();
    await h.service.open(link, owner({ role: 'SHOP_USER', tenantShopIds: undefined, accessibleShopIds: ['s1'] }), 'c');
    expect(h.prisma.shop.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['s1'] }, isActive: true });
    expect(h.prisma.storageLocation.findMany.mock.calls[0][0].where).toEqual({ shopId: { in: ['s1'] }, isActive: true });
  });

  it('a person with no shop at all is offered nothing, and the database is not asked for shops', async () => {
    const h = build();
    await expect(h.service.open(link, owner({ role: 'SHOP_USER', shopId: null, tenantShopIds: undefined }), 'c')).resolves.toBeNull();
    expect(h.prisma.shop.findMany).not.toHaveBeenCalled();
  });
});

describe('the data sent with the form', () => {
  const offer: ProductOffer = {
    categories: ['General', 'Rice & Grains'],
    units: [{ code: 'NOS', name: 'Numbers' }, { code: 'PKT', name: 'Packet' }],
    gstRates: [0, 5, 18],
    warehouses: [
      { id: 'w-many', name: 'Main warehouse', locations: [{ id: 'l1', label: 'Rack A' }, { id: 'l2', label: 'Rack B' }] },
      { id: 'w-one', name: 'Shop floor', locations: [{ id: 'l3', label: 'Counter' }] },
      { id: 'w-none', name: 'Godown', locations: [] },
    ],
  };
  const form = (prefill = {}, shop: string | null = 'w-many') => build().service.buildForm(offer, prefill, shop);

  it('declares exactly the keys the Flow JSON’s screen declares: the two cannot drift apart', () => {
    const declared = Object.keys(ADD_PRODUCT_FLOW_JSON.screens[0]!.data).sort();
    expect(Object.keys(form().data).sort()).toEqual(declared);
  });

  it('keeps to Meta’s limits: titles 30 characters, 200 options', () => {
    const big: ProductOffer = {
      ...offer,
      categories: Array.from({ length: 300 }, (_, i) => `Category number ${i} with a very long name indeed`),
      warehouses: Array.from({ length: 250 }, (_, i) => ({ id: `w${i}`, name: `Warehouse ${i} with an extremely long name`, locations: Array.from({ length: 250 }, (_, j) => ({ id: `l${i}-${j}`, label: `Location ${j} with a long label too` })) })),
    };
    const { data, context } = build().service.buildForm(big, {}, 'w0');
    expect(data.categories).toHaveLength(FLOW_LIMITS.options);
    expect(data.warehouses).toHaveLength(FLOW_LIMITS.options);
    for (const o of [...data.categories, ...data.warehouses, ...data.storage_locations, ...data.warehouses.flatMap((w) => w['on-select-action'].payload.storage_locations)]) expect(o.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
    expect(data.storage_locations).toHaveLength(FLOW_LIMITS.options);
    // What was offered is what is remembered: an id beyond the cap was never offered.
    expect(context.warehouses).toHaveLength(FLOW_LIMITS.options);
    expect(context.categories).toHaveLength(FLOW_LIMITS.options);
  });

  it('a warehouse with several locations asks, with one uses it, with none hides the question', () => {
    const { data } = form();
    const by = Object.fromEntries(data.warehouses.map((w) => [w.id, w['on-select-action'].payload]));
    expect(by['w-many']).toMatchObject({ storage_visible: true, storage_required: true, storage_locations: [{ id: 'l1', title: 'Rack A' }, { id: 'l2', title: 'Rack B' }] });
    expect(by['w-one']).toMatchObject({ storage_visible: false, storage_required: false, storage_locations: [{ id: 'l3', title: 'Counter' }] });
    expect(by['w-none']).toMatchObject({ storage_visible: false, storage_required: false });
    expect(by['w-none']!.storage_locations).toHaveLength(1); // a dropdown holds at least one option, even hidden
  });

  it('opens on the person’s own warehouse with its locations in place; a single location is preselected, several are not', () => {
    const several = form({}, 'w-many').data;
    expect(several).toMatchObject({ init_warehouse: 'w-many', storage_visible: true, storage_required: true, init_storage: '' });
    expect(several.storage_locations.map((l) => l.id)).toEqual(['l1', 'l2']);
    const one = form({}, 'w-one').data;
    expect(one).toMatchObject({ init_warehouse: 'w-one', storage_visible: false, init_storage: 'l3' });
  });

  it('with no warehouse of the person’s own, none is chosen, unless there is only one', () => {
    expect(form({}, null).data.init_warehouse).toBe('');
    expect(form({}, null).data.storage_visible).toBe(false);
    const single = build().service.buildForm({ ...offer, warehouses: [offer.warehouses[1]!] }, {}, null).data;
    expect(single.init_warehouse).toBe('w-one');
  });

  it('starting values that were not offered are dropped, never trusted', () => {
    const { data } = form({ category: 'Weapons', unit: 'KG', gstRate: 13, warehouseId: 'someone-elses-shop', hsnCode: '1006-30', name: '  Rice  ', sellingPrice: Number.NaN });
    expect(data).toMatchObject({ init_category: '', init_unit: '', init_gst: '', init_hsn: '100630', init_name: 'Rice', init_selling: '' });
    // An unknown warehouse falls back to the person's own.
    expect(data.init_warehouse).toBe('w-many');
  });

  it('keeps a valid GST rate, a valid unit and a stated warehouse', () => {
    const { data } = form({ gstRate: 5, unit: 'pkt', warehouseId: 'w-one', openingStock: 12 });
    expect(data).toMatchObject({ init_gst: '5', init_unit: 'PKT', init_warehouse: 'w-one', init_opening: '12' });
  });

  it('offers the GST rates the product form allows', () => {
    expect(form().data.gst_rates).toEqual([{ id: '0', title: '0%' }, { id: '5', title: '5%' }, { id: '18', title: '18%' }]);
  });

  it('what was offered is remembered by id', () => {
    const { context } = form();
    expect(context).toEqual({ categories: ['General', 'Rice & Grains'], units: ['NOS', 'PKT'], gst: ['0', '5', '18'], warehouses: ['w-many', 'w-one', 'w-none'], locations: ['l1', 'l2', 'l3'] });
  });
});

describe('AddProductFormService.loadOffer', () => {
  it('falls back to a General category and the standard units when the company has none', async () => {
    const h = build({ categories: [], uoms: [] });
    const offer = await h.service.loadOffer(owner());
    expect(offer.categories).toEqual(['General']);
    expect(offer.units.map((u) => u.code)).toContain('NOS');
  });

  it('labels a location by its name, or its code when it has none, and groups them by warehouse', async () => {
    const offer = await build().service.loadOffer(owner());
    expect(offer.warehouses.find((w) => w.id === 's1')!.locations).toEqual([{ id: 'l1', label: 'Rack A' }, { id: 'l2', label: 'B' }]);
  });
});
