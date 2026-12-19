import { STOCK_TRANSFER_FLOW_JSON } from './stock-transfer.flow';
import { StockTransferFormService } from './stock-transfer-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['stock_transfer:create'] } as never;

function build(options: { flowId?: string | null; mode?: string; missing?: string | null; moduleOn?: boolean; shops?: unknown[] } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_STOCK_TRANSFER_ID: options.flowId === null ? undefined : (options.flowId ?? '611'), WHATSAPP_FLOWS_MODE: options.mode };
  const prisma = { shop: { findMany: jest.fn().mockResolvedValue(options.shops ?? [{ id: 's1', shopName: 'Main warehouse' }, { id: 's2', shopName: 'Shop floor' }]) } };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-st', sessionId: 'sess', expiresAt: new Date() }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'stock_transfer:create' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new StockTransferFormService(prisma as never, sessions as never, modules as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, prisma, sessions, modules, registry };
}

afterEach(() => jest.restoreAllMocks());

describe('StockTransferFormService.open', () => {
  it('is not offered until its Flow id is set, to someone who may not create transfers, when the module is off, or with fewer than two warehouses', async () => {
    for (const options of [{ flowId: null }, { missing: 'stock_transfer:create' }, { moduleOn: false }, { shops: [{ id: 's1', shopName: 'Only one' }] }]) {
      jest.restoreAllMocks();
      const h = build(options);
      await expect(h.service.open(link, user, 'conv1')).resolves.toBeNull();
      expect(h.sessions.open).not.toHaveBeenCalled();
    }
    expect(build({ flowId: null }).service.isAvailable('c1')).toBe(false);
  });

  it('asks the create-transfer permission and the stock transfers module', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1');
    expect(h.registry.get).toHaveBeenCalledWith('create_stock_transfer');
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's1', 'stock-transfers');
  });

  it('sends the form with the warehouses, the person’s own as the source, and remembers only the ids it offered', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1');
    expect(reply).toMatchObject({ flow: { flowKey: 'stock_transfer', flowId: '611', token: 'tok-st', cta: 'Stock transfer', screen: 'STOCK_TRANSFER', mode: 'published' } });
    expect(reply!.flow!.data).toMatchObject({ warehouses: [{ id: 's1', title: 'Main warehouse' }, { id: 's2', title: 'Shop floor' }], init_from: 's1', init_to: '', init_items: '', init_notes: '' });
    expect(h.sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'stock_transfer', context: { warehouses: ['s1', 's2'] } });
    expect((await build({ mode: 'draft' }).service.open(link, user, 'conv1'))!.flow!.mode).toBe('draft');
  });
});

describe('StockTransferFormService.buildForm', () => {
  const warehouses = [{ id: 's1', name: 'Main' }, { id: 's2', name: 'Floor' }];
  const service = () => build().service;

  it('starts with what was kept, and drops a warehouse that was not offered', () => {
    expect(service().buildForm(warehouses, { fromId: 's2', toId: 's1', items: 'Rice, 1', notes: 'x' }, 's1').data).toMatchObject({ init_from: 's2', init_to: 's1', init_items: 'Rice, 1', init_notes: 'x' });
    expect(service().buildForm(warehouses, { fromId: 'nope', toId: 's2' }, 's1').data).toMatchObject({ init_from: '', init_to: 's2' });
  });

  it('never offers more than the dropdown holds, and its data keys are exactly the ones the screen declares', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ id: `s${i}`, name: `Warehouse number ${i} with a long name here` }));
    const { data, offer } = service().buildForm(many, {}, null);
    expect(data.warehouses).toHaveLength(FLOW_LIMITS.options);
    expect(offer.warehouses).toHaveLength(FLOW_LIMITS.options);
    for (const w of data.warehouses) expect(w.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
    expect(Object.keys(service().buildForm(warehouses, {}, null).data).sort()).toEqual(Object.keys(STOCK_TRANSFER_FLOW_JSON.screens[0]!.data).sort());
  });
});
