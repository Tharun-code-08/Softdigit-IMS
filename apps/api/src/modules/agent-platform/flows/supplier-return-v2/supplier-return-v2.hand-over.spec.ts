import { SupplierReturnV2AnswerHandler } from './supplier-return-v2.answer';
import { SUPPLIER_RETURN_V2_FLOW } from './supplier-return-v2.flow';
import { SupplierReturnV2FormService } from './supplier-return-v2.form.service';
import { MAX_LINES, type ReturnFlowContext, type ReturnLine } from './supplier-return-v2.state';

const user = { id: 'u1', companyId: 'c1', shopId: 'w-1', shopIds: ['w-1'], role: 'OWNER', permissions: ['shop:write'] };
const line = (over: Partial<ReturnLine> = {}): ReturnLine => ({ grItemId: 'gi-1', productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'BAG', quantity: 4, ...over });
const header = { receiptId: 'gr-1', reason: 'DAMAGED', remarks: 'Torn bags' };
const context = (over: Partial<ReturnFlowContext> = {}): ReturnFlowContext => ({ offered: { receipts: ['gr-1'], lines: ['gi-1'] }, header, lines: [line()], ...over });
const receipt = { number: 'GR-0042', supplier: 'Anand Foods', shopId: 'w-1', serialised: 0, lines: [{ grItemId: 'gi-1', productId: 'p-1', code: 'RICE25', description: 'Rice 25 kg bag', uom: 'BAG', left: 6 }, { grItemId: 'gi-3', productId: 'p-1', code: 'RICE25', description: 'Rice 25 kg bag', uom: 'BAG', left: 3 }] };

describe('SupplierReturnV2AnswerHandler', () => {
  function build(opts: { allowed?: boolean; receipt?: unknown; supplier?: unknown } = {}) {
    const prisma = { supplier: { findFirst: jest.fn().mockResolvedValue(opts.supplier === undefined ? { id: 'sup-1' } : opts.supplier) } };
    const typed = { saveChosen: jest.fn().mockResolvedValue(77) };
    const drafts = { createFromReading: jest.fn().mockResolvedValue({ taskNumber: 12, summary: 'Supplier return draft…', payload: { reading: true, version: 1, action: 'supplier_return', shop: { id: 'w-1', number: 'S1', name: 'Main' }, poDate: '2026-12-18', supplier: { id: 'sup-1', name: 'Anand Foods' }, remarks: null, lines: [{ index: 1, name: 'RICE25', productId: 'p-1', quantity: 4, rate: null, removed: false, isNew: false, doubts: [] }], asks: [], requires: [] } }) };
    const form = { mayCreate: jest.fn().mockResolvedValue(opts.allowed ?? true) };
    const endpoint = { returnableLines: jest.fn().mockResolvedValue(opts.receipt === undefined ? receipt : opts.receipt) };
    const forms = { register: jest.fn() };
    const handler = new SupplierReturnV2AnswerHandler(prisma as never, typed as never, drafts as never, form as never, endpoint as never, forms as never);
    return { handler, prisma, typed, drafts, form, endpoint, forms };
  }
  const answer = (ctx: ReturnFlowContext | null) => ({ link: {}, conversation: { id: 'conv1' }, session: { context: ctx, flowKey: SUPPLIER_RETURN_V2_FLOW }, answer: {}, user }) as never;

  it('registers itself under the form’s key', () => {
    const { handler, forms } = build();
    handler.onModuleInit();
    expect(forms.register).toHaveBeenCalledWith(handler);
    expect(handler.key).toBe('supplier_return_v2');
  });

  it('makes the supplier return draft from what the server held, with the receipt and the reason already chosen', async () => {
    const { handler, typed, drafts, endpoint } = build();
    const reply = await handler.handle(answer(context()));
    expect(endpoint.returnableLines).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), 'gr-1');
    expect(typed.saveChosen).toHaveBeenCalledWith({
      user: expect.objectContaining({ id: 'u1' }),
      companyId: 'c1',
      conversationId: 'conv1',
      action: 'supplier_return',
      lines: [{ name: 'RICE25 Rice 25 kg bag', code: 'RICE25', quantity: 4, unit: 'BAG', rate: null, productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'BAG' }],
      party: 'Anand Foods',
      supplierId: 'sup-1',
      date: null,
    });
    expect(drafts.createFromReading).toHaveBeenCalledWith(expect.anything(), 'c1', 'conv1', 77, 'supplier_return', {
      supplier: 'Anand Foods',
      shopId: 'w-1',
      remarks: 'Torn bags',
      choices: { reason: 'DAMAGED', document: 'gr-1', documentLabel: 'GR-0042' },
    });
    expect(reply).toMatchObject({ body: 'Supplier return draft…', prompt: 'Task #12: approve it?', buttons: expect.any(Array) });
  });

  it('adds up the lines of one product, and takes a supplier who is not on file as just a name', async () => {
    const { handler, typed } = build({ supplier: null });
    await handler.handle(answer(context({ lines: [line({ quantity: 4 }), line({ grItemId: 'gi-3', quantity: 2.5 })] })));
    expect(typed.saveChosen).toHaveBeenCalledWith(expect.objectContaining({ supplierId: null, lines: [expect.objectContaining({ productId: 'p-1', quantity: 6.5 })] }));
  });

  it('checks every line against what is left now, so goods returned meanwhile are not returned twice', async () => {
    const { handler, typed } = build();
    expect(await handler.handle(answer(context({ lines: [line({ quantity: 7 })] })))).toEqual({ body: expect.stringContaining('no longer available') });
    expect(await handler.handle(answer(context({ lines: [line({ grItemId: 'gi-9' })] })))).toEqual({ body: expect.stringContaining('no longer available') });
    expect(await build({ receipt: null }).handler.handle(answer(context()))).toEqual({ body: expect.stringContaining('no longer available') });
    expect(typed.saveChosen).not.toHaveBeenCalled();
  });

  it('makes nothing from an empty or missing return, one past the limit, or for a person who may no longer return goods', async () => {
    const { handler, typed } = build();
    for (const ctx of [null, context({ lines: [] }), context({ header: undefined }), context({ lines: Array.from({ length: MAX_LINES + 1 }, (_, i) => line({ grItemId: `x-${i}` })) })]) {
      expect(await handler.handle(answer(ctx))).toEqual({ body: 'That return had no items, so I did not make it. Open the menu and start again.' });
    }
    expect(await build({ allowed: false }).handler.handle(answer(context()))).toEqual({ body: '⛔ Your account may not return goods to a supplier.' });
    expect(typed.saveChosen).not.toHaveBeenCalled();
  });

  it('says what the draft engine refused when it is something the person can act on, and passes on anything else', async () => {
    const { handler, drafts } = build();
    drafts.createFromReading.mockRejectedValueOnce(new Error('This person may not make sales documents'));
    expect(await handler.handle(answer(context()))).toEqual({ body: 'I couldn’t make that return. This person may not make sales documents' });
    drafts.createFromReading.mockRejectedValueOnce(new Error('boom'));
    await expect(handler.handle(answer(context()))).rejects.toThrow('boom');
  });
});

describe('SupplierReturnV2FormService', () => {
  const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: '919800000001' } as never;
  const on = { WHATSAPP_FLOW_SUPPLIER_RETURN_V2_ID: '888', WHATSAPP_FLOW_PRIVATE_KEY: 'KEY', WHATSAPP_FLOW_SUPPLIER_RETURN_V2_COMPANY_IDS: 'c1' };

  function build(settings: Record<string, string | undefined> = on, opts: { permission?: boolean; stockRights?: boolean; module?: boolean; receipts?: number } = {}) {
    const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-1', sessionId: 's1', expiresAt: new Date() }) };
    const prisma = { goodsReceiptHeader: { findMany: jest.fn().mockResolvedValue(Array.from({ length: opts.receipts ?? 2 }, (_, i) => ({ id: `gr-${i}`, grNumber: `GR-${i}`, supplierName: 'Anand Foods', shopId: 'w1' }))) } };
    const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'purchase_order:create' }) };
    const modules = { isEnabled: jest.fn().mockResolvedValue(opts.module ?? true) };
    const service = new SupplierReturnV2FormService(sessions as never, { get: (k: string) => settings[k] } as never, prisma as never, registry as never, modules as never);
    const permissions = [...(opts.permission === false ? [] : ['purchase_order:create']), ...(opts.stockRights === false ? [] : ['shop:write'])];
    const person = { id: 'u1', companyId: 'c1', shopId: 'w1', shopIds: ['w1'], role: 'OWNER', permissions } as never;
    return { service, sessions, prisma, modules, person };
  }

  it('is offered only to the companies named, with its own Flow id and the endpoint’s key', () => {
    expect(build().service.isAvailable('c1')).toBe(true);
    expect(build().service.isAvailable('c2')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOW_SUPPLIER_RETURN_V2_ID: undefined }).service.isAvailable('c1')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOW_PRIVATE_KEY: '' }).service.isAvailable('c1')).toBe(false);
    expect(build({ ...on, WHATSAPP_FLOW_SUPPLIER_RETURN_V2_COMPANY_IDS: '' }).service.isAvailable('c1')).toBe(false);
  });

  it('opens a live form: a session of its own kind, and a message that opens it through the endpoint', async () => {
    const { service, sessions, person } = build();
    const reply = await service.open(link, person, 'conv1');
    expect(sessions.open).toHaveBeenCalledWith({ link, conversationId: 'conv1', flowKey: 'supplier_return_v2', context: { offered: { receipts: [], lines: [] }, lines: [] } });
    expect(reply?.flow).toEqual({ flowKey: 'supplier_return_v2', flowId: '888', token: 'tok-1', cta: 'Return to supplier', screen: 'RECEIPT', data: {}, live: true, mode: 'published' });
  });

  it('opens the unpublished version by its own switch only', async () => {
    expect((await build({ ...on, WHATSAPP_FLOW_SUPPLIER_RETURN_V2_MODE: 'draft' }).service.open(link, build().person, 'c'))?.flow?.mode).toBe('draft');
    expect((await build({ ...on, WHATSAPP_FLOWS_MODE: 'draft' }).service.open(link, build().person, 'c'))?.flow?.mode).toBe('published');
  });

  it('is not opened when it is off, the person lacks a right, the module is off, or there is no posted receipt: the single-screen form opens instead', async () => {
    expect(await build({}).service.open(link, build().person, 'c')).toBeNull();
    const noPermission = build(on, { permission: false });
    expect(await noPermission.service.open(link, noPermission.person, 'c')).toBeNull();
    const noStock = build(on, { stockRights: false });
    expect(await noStock.service.open(link, noStock.person, 'c')).toBeNull();
    const moduleOff = build(on, { module: false });
    expect(await moduleOff.service.open(link, moduleOff.person, 'c')).toBeNull();
    expect(moduleOff.modules.isEnabled).toHaveBeenCalledWith('c1', 'w1', 'returns');
    const none = build(on, { receipts: 0 });
    expect(await none.service.open(link, none.person, 'c')).toBeNull();
    expect(none.sessions.open).not.toHaveBeenCalled();
  });

  it('lists only posted receipts of this company’s stores that the person may use, newest first', async () => {
    const { service, prisma, person } = build();
    expect(await service.loadReceipts(person)).toEqual([{ id: 'gr-0', number: 'GR-0', supplier: 'Anand Foods', shopId: 'w1' }, { id: 'gr-1', number: 'GR-1', supplier: 'Anand Foods', shopId: 'w1' }]);
    expect(prisma.goodsReceiptHeader.findMany.mock.calls[0]![0]).toMatchObject({ where: { status: 'POSTED', shopId: { in: ['w1'] }, shop: { companyId: 'c1' } }, orderBy: [{ grDate: 'desc' }, { createdAt: 'desc' }], take: 100 });
  });
});
