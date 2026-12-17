import { LIST_DOC_FLOW_KEYS, LIST_DOCS, listDocFlowJson, type ListDocKind } from './list-document';
import { ListDocumentFormService } from './list-document-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['shop:write'] } as never;

function build(options: { ids?: Partial<Record<ListDocKind, string | null>>; mode?: string; missing?: string | null; moduleOn?: boolean; shops?: unknown[]; customers?: unknown[]; suppliers?: unknown[] } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOWS_MODE: options.mode };
  for (const kind of LIST_DOC_FLOW_KEYS) cfg[LIST_DOCS[kind].settingKey] = options.ids?.[kind] === null ? undefined : (options.ids?.[kind] ?? `7${LIST_DOC_FLOW_KEYS.indexOf(kind)}`);
  const prisma = {
    shop: { findMany: jest.fn().mockResolvedValue(options.shops ?? [{ id: 's1', shopName: 'Main warehouse' }, { id: 's2', shopName: 'Shop floor' }]) },
    customer: { findMany: jest.fn().mockResolvedValue(options.customers ?? [{ id: 'cu-1', customerName: 'Kumar Stores', shop: { shopName: 'Shop floor' } }]) },
    supplier: { findMany: jest.fn().mockResolvedValue(options.suppliers ?? [{ id: 'su-1', supplierName: 'Anand Foods' }]) },
  };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-ld', sessionId: 'sess', expiresAt: new Date() }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'shop:write' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new ListDocumentFormService(prisma as never, sessions as never, modules as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, prisma, sessions, modules, registry };
}

afterEach(() => jest.restoreAllMocks());

describe.each(LIST_DOC_FLOW_KEYS)('ListDocumentFormService: %s', (kind) => {
  const spec = LIST_DOCS[kind];

  it('is not offered until its own Flow id is set, to someone the assistant would not let, or when its module is off; nothing is stored', async () => {
    for (const options of [{ ids: { [kind]: null } }, { missing: 'shop:write' }, { moduleOn: false }]) {
      jest.restoreAllMocks();
      const h = build(options);
      await expect(h.service.open(kind, link, user, 'conv1')).resolves.toBeNull();
      expect(h.sessions.open).not.toHaveBeenCalled();
    }
    expect(build({ ids: { [kind]: null } }).service.isAvailable(kind, 'c1')).toBe(false);
    // Another kind's Flow id does not switch this one on.
    const other = LIST_DOC_FLOW_KEYS.find((k) => k !== kind)!;
    expect(build({ ids: { [kind]: null, [other]: '5' } }).service.isAvailable(kind, 'c1')).toBe(false);
  });

  it('asks the tool’s permission and its module', async () => {
    const h = build();
    await h.service.open(kind, link, user, 'conv1');
    expect(h.registry.get).toHaveBeenCalledWith(spec.tool);
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's1', spec.module);
  });

  it('sends its own form, remembering only the ids it offered, and the unpublished version in draft mode', async () => {
    const h = build();
    const reply = await h.service.open(kind, link, user, 'conv1');
    expect(reply).toMatchObject({ body: spec.intro, flow: { flowKey: kind, token: 'tok-ld', cta: spec.cta, screen: spec.screen, mode: 'published' } });
    const context = h.sessions.open.mock.calls[0][0].context;
    expect(Object.keys(context).sort()).toEqual([...(spec.party ? ['parties'] : []), ...(spec.warehouse ? ['warehouses'] : [])].sort());
    expect(h.sessions.open.mock.calls[0][0]).toMatchObject({ link, conversationId: 'conv1', flowKey: kind });
    expect((await build({ mode: 'draft' }).service.open(kind, link, user, 'conv1'))!.flow!.mode).toBe('draft');
  });

  it('its data keys are exactly the ones its screen declares', () => {
    const lists = { parties: [{ id: 'p1', name: 'Kumar', shopName: 'Main' }], warehouses: [{ id: 's1', name: 'Main' }], manyShops: false };
    const { data } = build().service.buildForm(kind, lists, {}, 's1');
    expect(Object.keys(data).sort()).toEqual(Object.keys(listDocFlowJson(kind).screens[0]!.data).sort());
  });

  it('with nothing to pick (no warehouse, or no one to pick) it is not offered', async () => {
    if (spec.warehouse) await expect(build({ shops: [] }).service.open(kind, link, user, 'conv1')).resolves.toBeNull();
    if (spec.party === 'customer') await expect(build({ customers: [] }).service.open(kind, link, user, 'conv1')).resolves.toBeNull();
    if (spec.party === 'supplier') await expect(build({ suppliers: [] }).service.open(kind, link, user, 'conv1')).resolves.toBeNull();
  });
});

describe('ListDocumentFormService: what each kind reads, as this person', () => {
  it('a count reads only warehouses', async () => {
    const h = build();
    await h.service.open('stock_count', link, user, 'conv1');
    expect(h.prisma.customer.findMany).not.toHaveBeenCalled();
    expect(h.prisma.supplier.findMany).not.toHaveBeenCalled();
  });

  it('a customer return reads active customers of the person’s shops in their company, naming the warehouse when there are several', async () => {
    const h = build();
    const reply = await h.service.open('customer_return', link, user, 'conv1');
    expect(h.prisma.customer.findMany.mock.calls[0][0]).toMatchObject({ where: { shopId: { in: ['s1', 's2'] }, isActive: true, shop: { companyId: 'c1', isActive: true } }, take: FLOW_LIMITS.options });
    expect((reply!.flow!.data as { parties: unknown[] }).parties).toEqual([{ id: 'cu-1', title: 'Kumar Stores · Shop floor' }]);
    expect(h.prisma.shop.findMany).not.toHaveBeenCalled();
  });

  it('a supplier return reads the company’s active suppliers and the person’s warehouses', async () => {
    const h = build();
    const reply = await h.service.open('supplier_return', link, user, 'conv1');
    expect(h.prisma.supplier.findMany.mock.calls[0][0]).toMatchObject({ where: { companyId: 'c1', isActive: true } });
    expect(reply!.flow!.data).toMatchObject({ parties: [{ id: 'su-1', title: 'Anand Foods' }], init_warehouse: 's1', warehouses: [{ id: 's1' }, { id: 's2' }] });
  });

  it('starts with what was kept and drops anything that was not offered; titles fit and lists are bounded', () => {
    const { service } = build();
    const lists = { parties: [{ id: 'p1', name: 'Kumar', shopName: 'Main' }], warehouses: [{ id: 's1', name: 'Main' }, { id: 's2', name: 'Floor' }], manyShops: true };
    expect(service.buildForm('supplier_return', lists, { partyId: 'p1', warehouseId: 's2', items: 'Rice, 1', remarks: 'x' }, 's1').data).toMatchObject({ init_party: 'p1', init_warehouse: 's2', init_items: 'Rice, 1', init_remarks: 'x' });
    expect(service.buildForm('supplier_return', lists, { partyId: 'nope', warehouseId: 'nope' }, 's1').data).toMatchObject({ init_party: '', init_warehouse: 's1' });
    const many = { parties: Array.from({ length: 250 }, (_, i) => ({ id: `p${i}`, name: `A very long party name number ${i} here`, shopName: 'Main' })), warehouses: [], manyShops: true };
    const { data, offer } = service.buildForm('customer_return', many, {}, null);
    expect(data.parties).toHaveLength(FLOW_LIMITS.options);
    expect(offer.parties).toHaveLength(FLOW_LIMITS.options);
    for (const p of data.parties!) expect(p.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
  });
});
