import { PURCHASE_ORDER_FLOW_JSON } from './purchase-order.flow';
import { PurchaseOrderFormService, type PurchaseOrderLists } from './purchase-order-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['purchase_order:create'] } as never;

function build(options: { flowId?: string | null; mode?: string; missing?: string | null; moduleOn?: boolean; suppliers?: unknown[]; shops?: unknown[] } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_PURCHASE_ORDER_ID: options.flowId === null ? undefined : (options.flowId ?? '888'), WHATSAPP_FLOWS_MODE: options.mode };
  const prisma = {
    supplier: { findMany: jest.fn().mockResolvedValue(options.suppliers ?? [{ id: 'sup-1', supplierName: 'Anand Foods' }, { id: 'sup-2', supplierName: 'Ravi Traders' }]) },
    shop: { findMany: jest.fn().mockResolvedValue(options.shops ?? [{ id: 's1', shopName: 'Main warehouse' }, { id: 's2', shopName: 'Shop floor' }]) },
  };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-po', sessionId: 'sess', expiresAt: new Date() }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'purchase_order:create' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new PurchaseOrderFormService(prisma as never, sessions as never, modules as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, prisma, sessions, modules, registry };
}

afterEach(() => jest.restoreAllMocks());

describe('PurchaseOrderFormService.open', () => {
  it('is not offered until its Flow id is set, to someone who may not create purchase orders, when the module is off, or with no warehouse', async () => {
    for (const options of [{ flowId: null }, { missing: 'purchase_order:create' }, { moduleOn: false }, { shops: [] as unknown[] }]) {
      jest.restoreAllMocks();
      const h = build(options);
      await expect(h.service.open(link, user, 'conv1')).resolves.toBeNull();
      expect(h.sessions.open).not.toHaveBeenCalled();
    }
    expect(build({ flowId: null }).service.isAvailable('c1')).toBe(false);
  });

  it('asks the create-PO permission and the purchase orders module', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1');
    expect(h.registry.get).toHaveBeenCalledWith('create_purchase_order');
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's1', 'purchase-orders');
  });

  it('sends the form with the company’s suppliers and the person’s warehouses, the person’s own chosen, and remembers what it offered', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1');
    expect(reply).toMatchObject({ body: expect.stringContaining('short form'), flow: { flowKey: 'purchase_order', flowId: '888', token: 'tok-po', cta: 'New purchase order', screen: 'PURCHASE_ORDER', mode: 'published' } });
    const data = reply!.flow!.data as Record<string, unknown>;
    expect(data.suppliers).toEqual([{ id: 'sup-1', title: 'Anand Foods' }, { id: 'sup-2', title: 'Ravi Traders' }, { id: '__other__', title: 'Other (type the name)' }]);
    expect(data).toMatchObject({ init_warehouse: 's1', init_supplier: '', init_items: '', init_remarks: '' });
    expect(h.sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'purchase_order', context: { suppliers: ['sup-1', 'sup-2'], warehouses: ['s1', 's2'] } });
  });

  it('reads suppliers of this company only, leaving a place for "Other", and only the shops the person may act in', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1');
    expect(h.prisma.supplier.findMany.mock.calls[0][0]).toMatchObject({ where: { companyId: 'c1', isActive: true }, take: 199 });
    expect(h.prisma.shop.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['s1', 's2'] }, isActive: true });
  });

  it('a person with no shop is offered nothing, and shops are not asked for', async () => {
    const h = build();
    await expect(h.service.open(link, { ...(user as object), role: 'SHOP_USER', shopId: null, tenantShopIds: undefined } as never, 'c')).resolves.toBeNull();
    expect(h.prisma.shop.findMany).not.toHaveBeenCalled();
  });

  it('can open the unpublished version for testing', async () => {
    expect((await build({ mode: 'draft' }).service.open(link, user, 'c'))!.flow!.mode).toBe('draft');
  });

  it('declares exactly the keys the Flow JSON’s screen declares: the two cannot drift apart', async () => {
    const reply = await build().service.open(link, user, 'conv1');
    expect(Object.keys(reply!.flow!.data).sort()).toEqual(Object.keys(PURCHASE_ORDER_FLOW_JSON.screens[0]!.data).sort());
  });
});

describe('the data sent with the form', () => {
  const lists: PurchaseOrderLists = { suppliers: [{ id: 'sup-1', name: 'Anand Foods' }, { id: 'sup-2', name: 'Ravi Traders' }], warehouses: [{ id: 'w1', name: 'Main' }, { id: 'w2', name: 'Shop floor' }] };
  const form = (prefill = {}, shop: string | null = 'w1') => build().service.buildForm(lists, prefill, shop);

  it('keeps to Meta’s limits: titles 30 characters and 200 options, with "Other" always there', () => {
    const big: PurchaseOrderLists = {
      suppliers: Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, name: `Supplier number ${i} with a very long name` })),
      warehouses: Array.from({ length: 250 }, (_, i) => ({ id: `w${i}`, name: `Warehouse ${i} with an extremely long name` })),
    };
    const { data, offer } = build().service.buildForm(big, {}, 'w0');
    expect(data.suppliers).toHaveLength(FLOW_LIMITS.options);
    expect(data.suppliers.at(-1)!.id).toBe('__other__');
    expect(data.warehouses).toHaveLength(FLOW_LIMITS.options);
    for (const o of [...data.suppliers, ...data.warehouses]) expect(o.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
    expect(offer.suppliers).toHaveLength(FLOW_LIMITS.options - 1);
    expect(offer.suppliers).not.toContain('__other__');
  });

  it('the person’s own warehouse, else the one they said, else the only one', () => {
    expect(form({}, 'w2').data.init_warehouse).toBe('w2');
    expect(form({ warehouseId: 'w2' }, 'w1').data.init_warehouse).toBe('w2');
    expect(form({}, null).data.init_warehouse).toBe('');
    expect(build().service.buildForm({ ...lists, warehouses: [lists.warehouses[1]!] }, {}, null).data.init_warehouse).toBe('w2');
  });

  it('a supplier named but not in the list starts as "Other", with the name filled in', () => {
    expect(form({ supplierId: 'sup-2' }).data).toMatchObject({ init_supplier: 'sup-2', init_supplier_name: '' });
    expect(form({ supplierName: 'Ravi Traders Pvt' }).data).toMatchObject({ init_supplier: '__other__', init_supplier_name: 'Ravi Traders Pvt' });
    expect(form({ supplierId: 'sup-of-another-company' }).data.init_supplier).toBe('');
  });

  it('starting values that were not offered are dropped, never trusted', () => {
    expect(form({ warehouseId: 'w-other' }, 'w1').data.init_warehouse).toBe('w1');
  });

  it('keeps what was typed, to the size of the box', () => {
    const { data } = form({ items: 'Rice, 10, 380\n'.repeat(100), remarks: 'r'.repeat(300) });
    expect(data.init_items.length).toBeLessThanOrEqual(600);
    expect(data.init_remarks.length).toBe(120);
  });
});
