import { GOODS_ISSUE_MENU_FORM, GoodsIssueV2AnswerHandler } from './goods-issue-v2.answer';
import { GOODS_ISSUE_V2_FLOW } from './goods-issue-v2.flow';
import { GoodsIssueV2FormService } from './goods-issue-v2.form.service';
import { MAX_LINES, type GiFlowContext, type GiLine } from './goods-issue-v2.state';

const user = { id: 'u1', companyId: 'c1', shopId: 'w-1', shopIds: ['w-1'], role: 'OWNER', permissions: ['goods_issue:create'] };
const line = (over: Partial<GiLine> = {}): GiLine => ({ productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'KG', quantity: 5, ...over });
const issue = { warehouseId: 'w-1', issueType: 'Usage', reason: 'Usage of the stock on 18/12/2026 and 10:15 PM' };
const context = (over: Partial<GiFlowContext> = {}): GiFlowContext => ({ offered: { warehouses: ['w-1'], products: ['p-1'] }, issue, lines: [line()], ...over });

describe('GoodsIssueV2AnswerHandler', () => {
  function build(opts: { allowed?: boolean; shop?: unknown; products?: unknown[] } = {}) {
    const prisma = {
      shop: { findFirst: jest.fn().mockResolvedValue(opts.shop === undefined ? { id: 'w-1' } : opts.shop) },
      product: { findMany: jest.fn().mockResolvedValue(opts.products ?? [{ id: 'p-1', productCode: 'RICE25' }]) },
    };
    const typed = { saveChosen: jest.fn().mockResolvedValue(77) };
    const drafts = { createFromReading: jest.fn().mockResolvedValue({ taskNumber: 12, summary: 'Goods issue draft…', payload: { reading: true, version: 1, action: 'goods_issue', shop: { id: 'w-1', number: 'S1', name: 'Main store' }, poDate: '2026-12-18', supplier: { id: null, name: null }, remarks: null, lines: [{ index: 1, name: 'RICE25', productId: 'p-1', quantity: 4, rate: null, removed: false, isNew: false, doubts: [] }], asks: [], requires: [] } }) };
    const form = { mayCreate: jest.fn().mockResolvedValue(opts.allowed ?? true), open: jest.fn().mockResolvedValue({ body: 'form' }) };
    const forms = { register: jest.fn(), registerOpener: jest.fn() };
    const handler = new GoodsIssueV2AnswerHandler(prisma as never, typed as never, drafts as never, form as never, forms as never);
    return { handler, prisma, typed, drafts, form, forms };
  }
  const answer = (ctx: GiFlowContext | null, over: Record<string, unknown> = {}) => ({ link: {}, conversation: { id: 'conv1' }, session: { context: ctx, flowKey: GOODS_ISSUE_V2_FLOW }, answer: {}, user: { ...user, ...over } }) as never;

  it('registers itself under the form’s key, and opens by the menu’s "Issue stock" form key', async () => {
    const { handler, forms, form } = build();
    handler.onModuleInit();
    expect(forms.register).toHaveBeenCalledWith(handler);
    expect(handler.key).toBe('goods_issue_v2');
    expect(forms.registerOpener).toHaveBeenCalledWith(GOODS_ISSUE_MENU_FORM, expect.any(Function));
    expect(GOODS_ISSUE_MENU_FORM).toBe('goods_issue');
    const opener = forms.registerOpener.mock.calls[0]![1] as (o: unknown) => Promise<unknown>;
    expect(await opener({ link: { id: 'l' }, user, conversationId: 'conv1' })).toEqual({ body: 'form' });
    expect(form.open).toHaveBeenCalledWith({ id: 'l' }, user, 'conv1');
  });

  it('makes the goods issue draft from the issue the server held, with the type already chosen, so the chat does not ask it again', async () => {
    const { handler, typed, drafts } = build();
    const reply = await handler.handle(answer(context()));
    expect(typed.saveChosen).toHaveBeenCalledWith({
      user: expect.objectContaining({ id: 'u1' }),
      companyId: 'c1',
      conversationId: 'conv1',
      action: 'goods_issue',
      lines: [{ name: 'RICE25 Rice 25 kg bag', code: 'RICE25', quantity: 5, unit: 'KG', rate: null, productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'KG' }],
      party: null,
      supplierId: null,
      date: null,
    });
    expect(drafts.createFromReading).toHaveBeenCalledWith(expect.anything(), 'c1', 'conv1', 77, 'goods_issue', { shopId: 'w-1', remarks: issue.reason, choices: { reason: 'Usage' } });
    expect(reply).toMatchObject({ body: 'Goods issue draft…', prompt: 'Task #12: approve it?', buttons: expect.any(Array) });
  });

  it('sends no remarks when the type needs none and none was typed', async () => {
    const { handler, drafts } = build();
    await handler.handle(answer(context({ issue: { warehouseId: 'w-1', issueType: 'Production', reason: '' } })));
    expect(drafts.createFromReading).toHaveBeenCalledWith(expect.anything(), 'c1', 'conv1', 77, 'goods_issue', { shopId: 'w-1', choices: { reason: 'Production' } });
  });

  it('makes nothing from an empty or missing issue, or one past the limit', async () => {
    const { handler, typed } = build();
    for (const ctx of [null, context({ lines: [] }), context({ issue: undefined }), context({ lines: Array.from({ length: MAX_LINES + 1 }, (_, i) => line({ productId: `p-${i}` })) })]) {
      expect(await handler.handle(answer(ctx))).toEqual({ body: 'That issue had no items, so I did not make it. Open the menu and start again.' });
    }
    expect(typed.saveChosen).not.toHaveBeenCalled();
  });

  it('makes nothing when the person may no longer issue stock, the store is not theirs or is gone, or a product has changed', async () => {
    expect(await build({ allowed: false }).handler.handle(answer(context()))).toEqual({ body: '⛔ Your account may not issue stock.' });
    expect(await build().handler.handle(answer(context({ issue: { ...issue, warehouseId: 'w-9' } })))).toEqual({ body: 'That store is not one you can use. Open the menu and start again.' });
    expect(await build({ shop: null }).handler.handle(answer(context()))).toEqual({ body: expect.stringContaining('no longer available') });
    const changed = build({ products: [] });
    expect(await changed.handler.handle(answer(context()))).toEqual({ body: expect.stringContaining('no longer available') });
    expect(changed.typed.saveChosen).not.toHaveBeenCalled();
    // A product that has become serial-numbered since is not issued from here.
    expect(changed.prisma.product.findMany.mock.calls[0]![0].where).toMatchObject({ isActive: true, isSerialised: false, companyId: 'c1' });
  });

  it('says what the draft engine refused when it is something the person can act on, and passes on anything else', async () => {
    const { handler, drafts } = build();
    drafts.createFromReading.mockRejectedValueOnce(new Error('This person may not issue stock'));
    expect(await handler.handle(answer(context()))).toEqual({ body: 'I couldn’t make that issue. This person may not issue stock' });
    drafts.createFromReading.mockRejectedValueOnce(new Error('boom'));
    await expect(handler.handle(answer(context()))).rejects.toThrow('boom');
  });
});

describe('GoodsIssueV2FormService', () => {
  const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: '919800000001' } as never;
  const on = { WHATSAPP_FLOW_GOODS_ISSUE_V2_ID: '777', WHATSAPP_FLOW_PRIVATE_KEY: 'KEY', WHATSAPP_FLOW_GOODS_ISSUE_V2_COMPANY_IDS: 'c1, c9' };

  function build(settings: Record<string, string | undefined> = on, opts: { permission?: boolean; module?: boolean; shops?: string[] } = {}) {
    const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-1', sessionId: 's1', expiresAt: new Date() }) };
    const prisma = { shop: { findMany: jest.fn().mockResolvedValue((opts.shops ?? ['w1']).map((id) => ({ id, shopName: `Store ${id}` }))) } };
    const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'goods_issue:create' }) };
    const modules = { isEnabled: jest.fn().mockResolvedValue(opts.module ?? true) };
    const service = new GoodsIssueV2FormService(sessions as never, { get: (k: string) => settings[k] } as never, prisma as never, registry as never, modules as never);
    const person = { id: 'u1', companyId: 'c1', shopId: 'w1', shopIds: ['w1'], role: 'OWNER', permissions: opts.permission === false ? [] : ['goods_issue:create'] } as never;
    return { service, sessions, prisma, modules, person };
  }

  it('is offered only to the companies named, and only with its own Flow id and the endpoint’s key set', () => {
    expect(build().service.isAvailable('c1')).toBe(true);
    expect(build().service.isAvailable('c9')).toBe(true);
    expect(build().service.isAvailable('c2')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOW_GOODS_ISSUE_V2_ID: '' }).service.isAvailable('c1')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOW_PRIVATE_KEY: undefined }).service.isAvailable('c1')).toBe(false);
    // The purchase order form's settings do not switch this one on.
    expect(build({ WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID: '555', WHATSAPP_FLOW_PURCHASE_ORDER_V2_COMPANY_IDS: 'c1', WHATSAPP_FLOW_PRIVATE_KEY: 'KEY' }).service.isAvailable('c1')).toBe(false);
  });

  it('is offered to nobody when no company is named, and still respects the list of companies the forms are on for', () => {
    expect(build({ ...on, WHATSAPP_FLOW_GOODS_ISSUE_V2_COMPANY_IDS: '' }).service.isAvailable('c1')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOWS_COMPANY_IDS: 'c9' }).service.isAvailable('c1')).toBe(false);
  });

  it('opens a live form: a session of its own kind, and a message that opens it through the endpoint', async () => {
    const { service, sessions, person } = build();
    const reply = await service.open(link, person, 'conv1');
    expect(sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'goods_issue_v2', context: { offered: { warehouses: [], products: [] }, lines: [] } });
    expect(reply?.flow).toEqual({ flowKey: 'goods_issue_v2', flowId: '777', token: 'tok-1', cta: 'New goods issue', screen: 'ISSUE', data: {}, live: true, mode: 'published' });
  });

  it('opens the unpublished version by its own switch only, not the one that applies to every form', async () => {
    expect((await build({ ...on, WHATSAPP_FLOW_GOODS_ISSUE_V2_MODE: 'draft' }).service.open(link, build().person, 'c'))?.flow?.mode).toBe('draft');
    expect((await build({ ...on, WHATSAPP_FLOWS_MODE: 'draft' }).service.open(link, build().person, 'c'))?.flow?.mode).toBe('published');
  });

  it('is not opened when it is off, the person may not issue stock, the module is off, or they have no store: the chat carries on', async () => {
    expect(await build({}).service.open(link, build().person, 'c')).toBeNull();
    const noPermission = build(on, { permission: false });
    expect(await noPermission.service.open(link, noPermission.person, 'c')).toBeNull();
    const moduleOff = build(on, { module: false });
    expect(await moduleOff.service.open(link, moduleOff.person, 'c')).toBeNull();
    const noStore = build(on, { shops: [] });
    expect(await noStore.service.open(link, noStore.person, 'c')).toBeNull();
    expect(noStore.sessions.open).not.toHaveBeenCalled();
    expect(moduleOff.modules.isEnabled).toHaveBeenCalledWith('c1', 'w1', 'goods-issues');
  });
});
