import { INVOICE_FLOW_JSON } from './invoice.flow';
import { InvoiceFormService, type InvoiceLists } from './invoice-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['shop:write'] } as never;
const row = (id: string, name: string, shopName = 'Main warehouse') => ({ id, customerName: name, shop: { shopName } });

function build(options: { flowId?: string | null; mode?: string; missing?: string | null; moduleOn?: boolean; customers?: unknown[] } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_INVOICE_ID: options.flowId === null ? undefined : (options.flowId ?? '321'), WHATSAPP_FLOWS_MODE: options.mode };
  const prisma = { customer: { findMany: jest.fn().mockResolvedValue(options.customers ?? [row('cu-1', 'Kumar Stores'), row('cu-2', 'Selvi Mart', 'Shop floor')]) } };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-inv', sessionId: 'sess', expiresAt: new Date() }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'shop:write' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new InvoiceFormService(prisma as never, sessions as never, modules as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, prisma, sessions, modules, registry };
}

afterEach(() => jest.restoreAllMocks());

describe('InvoiceFormService.open', () => {
  it('is not offered until its Flow id is set, to someone who may not create invoices, when the module is off, or with no customer; nothing is stored', async () => {
    for (const options of [{ flowId: null }, { missing: 'shop:write' }, { moduleOn: false }, { customers: [] as unknown[] }]) {
      jest.restoreAllMocks();
      const h = build(options);
      await expect(h.service.open(link, user, 'conv1')).resolves.toBeNull();
      expect(h.sessions.open).not.toHaveBeenCalled();
    }
    expect(build({ flowId: null }).service.isAvailable('c1')).toBe(false);
  });

  it('asks the create-invoice permission and the invoices module', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1');
    expect(h.registry.get).toHaveBeenCalledWith('create_invoice');
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's1', 'invoices');
  });

  it('reads only active customers of the shops this person may act in, in their company', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1');
    expect(h.prisma.customer.findMany.mock.calls[0][0]).toMatchObject({ where: { shopId: { in: ['s1', 's2'] }, isActive: true, shop: { companyId: 'c1', isActive: true } }, take: FLOW_LIMITS.options });
  });

  it('sends the form naming the warehouse when there are several, and remembers only the ids it offered', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1');
    expect(reply).toMatchObject({ flow: { flowKey: 'invoice', flowId: '321', token: 'tok-inv', cta: 'New invoice', screen: 'INVOICE', mode: 'published' } });
    expect((reply!.flow!.data as { customers: unknown[] }).customers).toEqual([{ id: 'cu-1', title: 'Kumar Stores · Main warehouse' }, { id: 'cu-2', title: 'Selvi Mart · Shop floor' }]);
    expect(h.sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'invoice', context: { customers: ['cu-1', 'cu-2'] } });
    expect((await build({ mode: 'draft' }).service.open(link, user, 'conv1'))!.flow!.mode).toBe('draft');
  });

  it('a person with one warehouse sees plain names', async () => {
    const one = { ...(user as object), tenantShopIds: ['s1'] } as never;
    const reply = await build({ customers: [row('cu-1', 'Kumar Stores')] }).service.open(link, one, 'conv1');
    expect((reply!.flow!.data as { customers: unknown[] }).customers[0]).toEqual({ id: 'cu-1', title: 'Kumar Stores' });
  });
});

describe('InvoiceFormService.buildForm', () => {
  const lists: InvoiceLists = { customers: [{ id: 'cu-1', name: 'Kumar Stores', shopName: 'Main' }], manyShops: false };
  const service = () => build().service;

  it('starts with what was kept, and drops a customer that was not offered', () => {
    expect(service().buildForm(lists, { customerId: 'cu-1', total: '500', dueDate: '31/12/2026', remarks: 'x' }).data).toMatchObject({ init_customer: 'cu-1', init_total: '500', init_due_date: '31/12/2026', init_remarks: 'x' });
    expect(service().buildForm(lists, { customerId: 'not-offered' }).data.init_customer).toBe('');
  });

  it('never offers more than the dropdown holds, and every title fits', () => {
    const many: InvoiceLists = { customers: Array.from({ length: 250 }, (_, i) => ({ id: `cu-${i}`, name: `A customer with a very long name number ${i}`, shopName: 'Main' })), manyShops: true };
    const { data, offer } = service().buildForm(many, {});
    expect(data.customers).toHaveLength(FLOW_LIMITS.options);
    expect(offer.customers).toHaveLength(FLOW_LIMITS.options);
    for (const c of data.customers) expect(c.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
  });

  it('its data keys are exactly the ones the screen declares', () => {
    expect(Object.keys(service().buildForm(lists, {}).data).sort()).toEqual(Object.keys(INVOICE_FLOW_JSON.screens[0]!.data).sort());
  });
});
