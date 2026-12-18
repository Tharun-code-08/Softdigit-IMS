import { PurchaseOrderV2FormService } from './purchase-order-v2.form.service';

const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: '919800000001' } as never;
const user = { id: 'u1', companyId: 'c1' } as never;
const on = { WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID: '555', WHATSAPP_FLOW_PRIVATE_KEY: 'KEY', WHATSAPP_FLOW_PURCHASE_ORDER_V2_COMPANY_IDS: 'c1, c9' };

function build(settings: Record<string, string | undefined> = on, opts: { allowed?: boolean; warehouses?: unknown[] } = {}) {
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-1', sessionId: 's1', expiresAt: new Date() }) };
  const form = { mayCreate: jest.fn().mockResolvedValue(opts.allowed ?? true), loadLists: jest.fn().mockResolvedValue({ suppliers: [], warehouses: opts.warehouses ?? [{ id: 'w1', name: 'Main' }] }) };
  const service = new PurchaseOrderV2FormService(sessions as never, form as never, { get: (k: string) => settings[k] } as never);
  return { service, sessions, form };
}

describe('PurchaseOrderV2FormService', () => {
  it('is offered only to the companies named, and only with the Flow id and the endpoint’s key set', () => {
    expect(build().service.isAvailable('c1')).toBe(true);
    expect(build().service.isAvailable('c9')).toBe(true);
    expect(build().service.isAvailable('c2')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID: '' }).service.isAvailable('c1')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOW_PRIVATE_KEY: undefined }).service.isAvailable('c1')).toBe(false);
  });

  it('is offered to nobody when no company is named, so setting the Flow id alone changes no menu', () => {
    expect(build({ ...on, WHATSAPP_FLOW_PURCHASE_ORDER_V2_COMPANY_IDS: '' }).service.isAvailable('c1')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOW_PURCHASE_ORDER_V2_COMPANY_IDS: undefined }).service.isAvailable('c1')).toBe(false);
  });

  it('still respects the list of companies the forms are on for', () => {
    expect(build({ ...on, WHATSAPP_FLOWS_COMPANY_IDS: 'c9' }).service.isAvailable('c1')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOWS_COMPANY_IDS: 'c1' }).service.isAvailable('c1')).toBe(true);
  });

  it('opens a live form: a session of its own kind, and a message that opens it through the endpoint', async () => {
    const { service, sessions } = build();
    const reply = await service.open(link, user, 'conv1');
    expect(sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'purchase_order_v2', context: { offered: { suppliers: [], warehouses: [], products: [] }, lines: [] } });
    expect(reply?.flow).toEqual({ flowKey: 'purchase_order_v2', flowId: '555', token: 'tok-1', cta: 'New purchase order', screen: 'ORDER', data: {}, live: true, mode: 'published' });
  });

  it('opens the unpublished version while it is being tried, by its own switch', async () => {
    const reply = await build({ ...on, WHATSAPP_FLOW_PURCHASE_ORDER_V2_MODE: 'draft' }).service.open(link, user, 'conv1');
    expect(reply?.flow?.mode).toBe('draft');
  });

  it('is not put in draft by the setting that applies to every other form', async () => {
    const reply = await build({ ...on, WHATSAPP_FLOWS_MODE: 'draft' }).service.open(link, user, 'conv1');
    expect(reply?.flow?.mode).toBe('published');
  });

  it('opens nothing, and starts no session, when it is off, the person may not, or there is no warehouse', async () => {
    const off = build({});
    expect(await off.service.open(link, user, 'conv1')).toBeNull();
    expect(off.sessions.open).not.toHaveBeenCalled();
    const denied = build(on, { allowed: false });
    expect(await denied.service.open(link, user, 'conv1')).toBeNull();
    const none = build(on, { warehouses: [] });
    expect(await none.service.open(link, user, 'conv1')).toBeNull();
    expect(denied.sessions.open).not.toHaveBeenCalled();
    expect(none.sessions.open).not.toHaveBeenCalled();
  });
});
