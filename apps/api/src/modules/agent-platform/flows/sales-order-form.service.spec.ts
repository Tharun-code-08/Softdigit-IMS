import { SALES_ORDER_FLOW_JSON } from './sales-order.flow';
import { SalesOrderFormService, type SalesOrderLists } from './sales-order-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['shop:write'] } as never;
const row = (id: string, name: string, shopId = 's1', shopName = 'Main warehouse') => ({ id, customerName: name, shopId, shop: { shopName } });

function build(options: { flowId?: string | null; mode?: string; missing?: string | null; moduleOn?: boolean; customers?: unknown[]; shops?: unknown[]; user?: unknown } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_SALES_ORDER_ID: options.flowId === null ? undefined : (options.flowId ?? '888'), WHATSAPP_FLOWS_MODE: options.mode };
  const prisma = {
    customer: { findMany: jest.fn().mockResolvedValue(options.customers ?? [row('cu-1', 'Kumar Stores'), row('cu-2', 'Selvi Mart', 's2', 'Shop floor')]) },
    shop: { findMany: jest.fn().mockResolvedValue(options.shops ?? [{ id: 's1' }, { id: 's2' }]) },
  };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-so', sessionId: 'sess', expiresAt: new Date() }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'shop:write' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new SalesOrderFormService(prisma as never, sessions as never, modules as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, prisma, sessions, modules, registry };
}

afterEach(() => jest.restoreAllMocks());

describe('SalesOrderFormService.open', () => {
  it('is not offered until its Flow id is set, to someone who may not create sales orders, or when the module is off; nothing is read', async () => {
    for (const options of [{ flowId: null }, { missing: 'shop:write' }, { moduleOn: false }]) {
      jest.restoreAllMocks();
      const h = build(options);
      await expect(h.service.open(link, user, 'conv1')).resolves.toBeNull();
      expect(h.prisma.customer.findMany).not.toHaveBeenCalled();
      expect(h.sessions.open).not.toHaveBeenCalled();
    }
    expect(build({ flowId: null }).service.isAvailable('c1')).toBe(false);
  });

  it('asks the create-sales-order permission and the sales module', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1');
    expect(h.registry.get).toHaveBeenCalledWith('create_sales_order');
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's1', 'sales');
  });

  it('reads only active customers of the shops this person may act in, in their company', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1');
    expect(h.prisma.customer.findMany.mock.calls[0][0]).toMatchObject({ where: { shopId: { in: ['s1', 's2'] }, isActive: true, shop: { companyId: 'c1', isActive: true } }, take: FLOW_LIMITS.options - 1 });
  });

  it('sends the form with the customers, naming the warehouse when there are several, and remembers what it offered', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1');
    expect(reply).toMatchObject({ body: expect.stringContaining('short form'), flow: { flowKey: 'sales_order', flowId: '888', token: 'tok-so', cta: 'New sales order', screen: 'SALES_ORDER', mode: 'published' } });
    const data = reply!.flow!.data as Record<string, unknown>;
    expect(data.customers).toEqual([{ id: 'cu-1', title: 'Kumar Stores · Main warehouse' }, { id: 'cu-2', title: 'Selvi Mart · Shop floor' }, { id: '__other__', title: 'Other (type the name)' }]);
    expect(data).toMatchObject({ init_customer: '', init_customer_name: '', init_items: '', init_remarks: '' });
    expect(h.sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'sales_order', context: { customers: ['cu-1', 'cu-2'], newCustomerShopId: 's1' } });
  });

  it('a person with one warehouse sees plain customer names', async () => {
    const one = { ...(user as object), shopId: 's1', tenantShopIds: ['s1'] } as never;
    const h = build({ customers: [row('cu-1', 'Kumar Stores')], shops: [{ id: 's1' }] });
    const reply = await h.service.open(link, one, 'conv1');
    expect((reply!.flow!.data as { customers: unknown[] }).customers[0]).toEqual({ id: 'cu-1', title: 'Kumar Stores' });
  });

  it('a new customer goes to the person’s own warehouse, else their only one, else nowhere (and "Other" is then not offered)', async () => {
    const noHome = { ...(user as object), shopId: undefined, tenantShopIds: ['s1', 's2'] } as never;
    const h = build();
    const reply = await h.service.open(link, noHome, 'conv1');
    expect((reply!.flow!.data as { customers: Array<{ id: string }> }).customers.map((c) => c.id)).toEqual(['cu-1', 'cu-2']);
    expect(h.sessions.open.mock.calls[0][0].context).toEqual({ customers: ['cu-1', 'cu-2'], newCustomerShopId: null });
    const sole = { ...(user as object), shopId: undefined, tenantShopIds: ['s2'] } as never;
    const h2 = build({ shops: [{ id: 's2' }] });
    await h2.service.open(link, sole, 'conv1');
    expect(h2.sessions.open.mock.calls[0][0].context).toMatchObject({ newCustomerShopId: 's2' });
  });

  it('with no customer to pick and nowhere to add one, it is not offered', async () => {
    const h = build({ customers: [], shops: [{ id: 's1' }, { id: 's2' }] });
    await expect(h.service.open(link, { ...(user as object), shopId: undefined } as never, 'conv1')).resolves.toBeNull();
    // With a home warehouse a new customer can still be typed.
    jest.restoreAllMocks();
    const ok = build({ customers: [] });
    await expect(ok.service.open(link, user, 'conv1')).resolves.toMatchObject({ flow: { flowKey: 'sales_order' } });
  });

  it('the draft-mode setting sends the unpublished version', async () => {
    const reply = await build({ mode: 'draft' }).service.open(link, user, 'conv1');
    expect(reply!.flow!.mode).toBe('draft');
  });
});

describe('SalesOrderFormService.buildForm', () => {
  const lists: SalesOrderLists = { customers: [{ id: 'cu-1', name: 'Kumar Stores', shopId: 's1', shopName: 'Main' }], newCustomerShopId: 's1', manyShops: false };
  const service = () => build().service;

  it('starts with what was kept: a listed customer, the items as typed, the remarks', () => {
    const { data } = service().buildForm(lists, { customerId: 'cu-1', items: 'Rice, 1', remarks: 'urgent' });
    expect(data).toMatchObject({ init_customer: 'cu-1', init_items: 'Rice, 1', init_remarks: 'urgent' });
  });

  it('a typed customer starts as "Other" with the name; a customer id that was not offered is dropped, never trusted', () => {
    expect(service().buildForm(lists, { customerName: 'Selvi' }).data).toMatchObject({ init_customer: '__other__', init_customer_name: 'Selvi' });
    expect(service().buildForm(lists, { customerId: 'not-offered' }).data.init_customer).toBe('');
    // No way to add one: a typed name cannot start as "Other".
    expect(service().buildForm({ ...lists, newCustomerShopId: null }, { customerName: 'Selvi' }).data).toMatchObject({ init_customer: '', init_customer_name: '' });
  });

  it('never offers more than the dropdown holds, and every title fits Meta’s limit', () => {
    const many: SalesOrderLists = { ...lists, customers: Array.from({ length: 250 }, (_, i) => ({ id: `cu-${i}`, name: `A customer with a very long name number ${i}`, shopId: 's1', shopName: 'Main' })) };
    const { data, offer } = service().buildForm(many, {});
    expect(data.customers.length).toBeLessThanOrEqual(FLOW_LIMITS.options);
    expect(offer.customers).toHaveLength(FLOW_LIMITS.options - 1);
    for (const c of data.customers) expect(c.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
  });

  it('its default values fit the screen it fills', () => {
    const { data } = service().buildForm(lists, {});
    const declared = Object.keys(SALES_ORDER_FLOW_JSON.screens[0]!.data);
    expect(Object.keys(data).sort()).toEqual(declared.sort());
  });
});
