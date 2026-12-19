import { WRITE_OFF_FLOW_JSON } from './write-off.flow';
import { WriteOffFormService } from './write-off-form.service';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['damage:create'] } as never;

function build(options: { flowId?: string | null; mode?: string; missing?: string | null; shops?: unknown[] } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_WRITE_OFF_ID: options.flowId === null ? undefined : (options.flowId ?? '612'), WHATSAPP_FLOWS_MODE: options.mode };
  const prisma = { shop: { findMany: jest.fn().mockResolvedValue(options.shops ?? [{ id: 's1', shopName: 'Main warehouse' }, { id: 's2', shopName: 'Shop floor' }]) } };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-wo', sessionId: 'sess', expiresAt: new Date() }) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'damage:create' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new WriteOffFormService(prisma as never, sessions as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, prisma, sessions, registry };
}

afterEach(() => jest.restoreAllMocks());

describe('WriteOffFormService.open', () => {
  it('is not offered until its Flow id is set, to someone who may not write stock off, or with no warehouse', async () => {
    for (const options of [{ flowId: null }, { missing: 'damage:create' }, { shops: [] as unknown[] }]) {
      jest.restoreAllMocks();
      const h = build(options);
      await expect(h.service.open(link, user, 'conv1')).resolves.toBeNull();
      expect(h.sessions.open).not.toHaveBeenCalled();
    }
    expect(build({ flowId: null }).service.isAvailable('c1')).toBe(false);
  });

  it('asks the write-off permission, and sends the form with the person’s own warehouse chosen and the reasons', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1');
    expect(h.registry.get).toHaveBeenCalledWith('write_off_stock');
    expect(reply).toMatchObject({ flow: { flowKey: 'write_off', flowId: '612', token: 'tok-wo', cta: 'Write off stock', screen: 'WRITE_OFF', mode: 'published' } });
    const data = reply!.flow!.data as { reasons: Array<{ id: string }> };
    expect(reply!.flow!.data).toMatchObject({ init_warehouse: 's1', init_product: '', init_quantity: '', init_reason: '' });
    expect(data.reasons.map((r) => r.id)).toEqual(['damaged', 'expired', 'lost', 'spoiled', 'other']);
    expect(h.sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'write_off', context: { warehouses: ['s1', 's2'] } });
    expect((await build({ mode: 'draft' }).service.open(link, user, 'conv1'))!.flow!.mode).toBe('draft');
  });

  it('starts with what was kept, drops values that were not offered, and declares exactly the keys the screen declares', () => {
    const { service } = build();
    const warehouses = [{ id: 's1', name: 'Main' }];
    expect(service.buildForm(warehouses, { warehouseId: 's1', product: 'Rice', quantity: '2', reasonId: 'expired', remarks: 'x' }, null).data).toMatchObject({ init_warehouse: 's1', init_product: 'Rice', init_quantity: '2', init_reason: 'expired', init_remarks: 'x' });
    expect(service.buildForm(warehouses, { warehouseId: 'nope', reasonId: 'made-up' }, null).data).toMatchObject({ init_warehouse: 's1', init_reason: '' });
    expect(Object.keys(service.buildForm(warehouses, {}, null).data).sort()).toEqual(Object.keys(WRITE_OFF_FLOW_JSON.screens[0]!.data).sort());
  });
});
