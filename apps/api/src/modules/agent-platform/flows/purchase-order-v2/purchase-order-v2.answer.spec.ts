import { PurchaseOrderV2AnswerHandler } from './purchase-order-v2.answer';
import { PURCHASE_ORDER_V2_FLOW } from './purchase-order-v2.flow';
import type { FlowLine, PoFlowContext } from './purchase-order-v2.state';

const user = { id: 'u1', companyId: 'c1', shopId: 'w-1', shopIds: ['w-1'], role: 'OWNER', permissions: ['purchase_order:create'] };
const line = (over: Partial<FlowLine> = {}): FlowLine => ({ productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'BAG', quantity: 50, rate: 1250, taxPercent: 5, ...over });
const order = { supplier: { kind: 'listed' as const, id: 'sup-1' }, warehouseId: 'w-1', poDate: '2026-12-17', paymentTerms: 'Net 45', remarks: 'Urgent' };
const context = (over: Partial<PoFlowContext> = {}): PoFlowContext => ({ offered: { suppliers: ['sup-1'], warehouses: ['w-1'], products: ['p-1'] }, order, lines: [line()], ...over });

function build(opts: { allowed?: boolean; supplier?: unknown; shop?: unknown; products?: unknown[]; accessible?: string[] } = {}) {
  const prisma = {
    shop: { findFirst: jest.fn().mockResolvedValue(opts.shop === undefined ? { id: 'w-1' } : opts.shop) },
    supplier: { findFirst: jest.fn().mockResolvedValue(opts.supplier === undefined ? { id: 'sup-1', supplierName: 'Anand Foods' } : opts.supplier) },
    product: { findMany: jest.fn().mockResolvedValue(opts.products ?? [{ id: 'p-1', productCode: 'RICE25' }]) },
  };
  const typed = { saveChosen: jest.fn().mockResolvedValue(77) };
  const drafts = { createFromReading: jest.fn().mockResolvedValue({ taskNumber: 12, summary: 'Purchase order draft…', payload: { reading: true, version: 1, action: 'purchase_order', shop: { id: 'w-1', number: 'S1', name: 'Main' }, poDate: '2026-12-17', remarks: null, supplier: { id: 'sup-1', name: 'Anand Foods' }, lines: [{ index: 1, name: 'RICE25', productId: 'p-1', quantity: 50, rate: 1250, removed: false, isNew: false, doubts: [] }], asks: [], requires: [] } }) };
  const form = { mayCreate: jest.fn().mockResolvedValue(opts.allowed ?? true) };
  const forms = { register: jest.fn() };
  const handler = new PurchaseOrderV2AnswerHandler(prisma as never, typed as never, drafts as never, form as never, forms as never);
  return { handler, prisma, typed, drafts, form, forms };
}

const answer = (ctx: PoFlowContext | null, over: Record<string, unknown> = {}) => ({ link: {}, conversation: { id: 'conv1' }, session: { context: ctx, flowKey: PURCHASE_ORDER_V2_FLOW }, answer: {}, user: { ...user, ...over } }) as never;

describe('PurchaseOrderV2AnswerHandler', () => {
  it('registers itself under the form’s key', () => {
    const { handler, forms } = build();
    handler.onModuleInit();
    expect(forms.register).toHaveBeenCalledWith(handler);
    expect(handler.key).toBe('purchase_order_v2');
  });

  it('makes the approval draft from the order the server held, with the chosen products, the supplier from the database and the terms picked', async () => {
    const { handler, typed, drafts } = build();
    const reply = await handler.handle(answer(context()));
    expect(typed.saveChosen).toHaveBeenCalledWith({
      user: expect.objectContaining({ id: 'u1' }),
      companyId: 'c1',
      conversationId: 'conv1',
      action: 'purchase_order',
      lines: [{ name: 'RICE25 Rice 25 kg bag', code: 'RICE25', quantity: 50, unit: 'BAG', rate: 1250, productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'BAG' }],
      party: 'Anand Foods',
      supplierId: 'sup-1',
      date: '2026-12-17',
    });
    expect(drafts.createFromReading).toHaveBeenCalledWith(expect.anything(), 'c1', 'conv1', 77, 'purchase_order', { supplier: 'Anand Foods', shopId: 'w-1', remarks: 'Urgent', paymentTerms: 'Net 45' });
    expect(reply).toMatchObject({ body: 'Purchase order draft…', prompt: 'Task #12: approve it?', buttons: expect.any(Array) });
  });

  it('takes a supplier who was typed as typed, without a supplier id', async () => {
    const { handler, typed, prisma } = build();
    await handler.handle(answer(context({ order: { ...order, supplier: { kind: 'typed', name: 'New Co' } } })));
    expect(prisma.supplier.findFirst).not.toHaveBeenCalled();
    expect(typed.saveChosen).toHaveBeenCalledWith(expect.objectContaining({ party: 'New Co', supplierId: null }));
  });

  it('makes nothing from an empty or missing order, or one past the limit', async () => {
    const { handler, typed } = build();
    for (const ctx of [null, context({ lines: [] }), context({ order: undefined }), context({ lines: Array.from({ length: 201 }, (_, i) => line({ productId: `p-${i}` })) })]) {
      expect(await handler.handle(answer(ctx))).toEqual({ body: expect.stringContaining('had no items') });
    }
    expect(typed.saveChosen).not.toHaveBeenCalled();
  });

  it('checks the person and everything on the order again, and makes nothing when it fails', async () => {
    const denied = build({ allowed: false });
    expect(await denied.handler.handle(answer(context()))).toEqual({ body: '⛔ Your account may not create purchase orders.' });
    const otherWarehouse = build();
    expect((await otherWarehouse.handler.handle(answer(context(), { shopIds: ['w-9'], role: 'SHOP_USER', shopId: 'w-9' }))).body).toContain('not one you can use');
    expect((await build({ shop: null }).handler.handle(answer(context()))).body).toContain('no longer available');
    expect((await build({ supplier: null }).handler.handle(answer(context()))).body).toContain('no longer available');
    expect((await build({ products: [] }).handler.handle(answer(context()))).body).toContain('no longer available');
    for (const b of [denied, otherWarehouse]) expect(b.typed.saveChosen).not.toHaveBeenCalled();
  });

  it('says a refusal the person can act on, and lets any other failure through', async () => {
    const refused = build();
    refused.drafts.createFromReading.mockRejectedValueOnce(new Error('The purchase orders module is not enabled'));
    expect((await refused.handler.handle(answer(context()))).body).toBe('I couldn’t make that order. The purchase orders module is not enabled');
    const broken = build();
    broken.drafts.createFromReading.mockRejectedValueOnce(new Error('database exploded'));
    await expect(broken.handler.handle(answer(context()))).rejects.toThrow('database exploded');
  });
});
