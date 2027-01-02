import { ReceiveGoodsAnswerHandler } from './receive-goods-answer.handler';
import type { ReceivableLine } from './receive-lines';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1'], permissions: ['goods_receipt:create'] } as never;

const line = (n: number, over: Partial<ReceivableLine> = {}): ReceivableLine => ({ n, productId: `p${n}`, name: `Product ${n}`, remaining: 10, rate: 100, uom: 'NOS', serialised: false, expiry: 'NONE', ...over });
const context = (over: Record<string, unknown> = {}) => ({ poId: 'po1', poNumber: 'PO-00042', shopId: 's1', locations: ['l1', 'l2'], lines: [line(1), line(2)], shown: 2, ...over });
const session = (ctx: unknown = context()) => ({ id: 's1', flowKey: 'receive_goods', context: ctx }) as never;
const good = { storage_location: 'l1', items: '1) Product 1, 6\n2) Product 2, 10, B7, 31/03/2028', supplier_ref: 'INV-77', remarks: 'by van' };

function build(options: { mayReceive?: boolean; locations?: unknown[]; result?: unknown; reopen?: unknown } = {}) {
  const prisma = { storageLocation: { findMany: jest.fn().mockResolvedValue(options.locations ?? [{ id: 'l1' }, { id: 'l2' }]) } };
  const receipts = { draftReceiptFromForm: jest.fn().mockResolvedValue(options.result ?? { task_number: 71, summary: '📦 *Goods receipt draft*' }) };
  const form = {
    mayReceive: jest.fn().mockResolvedValue(options.mayReceive ?? true),
    open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: 'receive_goods', flowId: '1', token: 'tok2', cta: 'Receive goods', screen: 'RECEIVE_GOODS', data: { init_items: 'x' } } } : options.reopen),
  };
  const forms = { register: jest.fn() };
  const handler = new ReceiveGoodsAnswerHandler(prisma as never, receipts as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, sess: unknown = session(), u: unknown = user) => handler.handle({ link, conversation, session: sess, answer, user: u } as never);
  return { handler, run, prisma, receipts, form, forms };
}

describe('ReceiveGoodsAnswerHandler: a good answer becomes the goods receipt draft, never a receipt', () => {
  it('drafts it for the order in the session, with the lines by their number, and offers Approve and Cancel', async () => {
    const h = build();
    const reply = await h.run(good);
    expect(h.receipts.draftReceiptFromForm).toHaveBeenCalledTimes(1);
    const [ctx, input] = h.receipts.draftReceiptFromForm.mock.calls[0];
    expect(ctx).toMatchObject({ companyId: 'c1', conversationId: 'conv1', linkId: 'link1' });
    expect(input).toEqual({
      po_id: 'po1', storage_location_id: 'l1',
      lines: [{ productId: 'p1', rate: 100, quantity: 6 }, { productId: 'p2', rate: 100, quantity: 10, batchNumber: 'B7', expiryDate: '2028-03-31' }],
      supplier_ref: 'INV-77', remarks: 'by van', full: false,
    });
    expect(reply).toMatchObject({ body: expect.stringContaining('Goods receipt draft'), buttons: [{ id: 'approve #71' }, { id: 'cancel #71' }], prompt: 'Task #71: approve it?' });
  });

  it('a receipt of every line in full is a full receipt', async () => {
    const h = build();
    await h.run({ ...good, items: '1) a, 10\n2) b, 10' });
    expect(h.receipts.draftReceiptFromForm.mock.calls[0][1]).toMatchObject({ full: true });
  });

  it('the order is the one in the session: an order id inside the answer is ignored', async () => {
    const h = build();
    await h.run({ ...good, po_id: 'someone-elses', purchase_order_id: 'x' });
    expect(h.receipts.draftReceiptFromForm.mock.calls[0][1]).toMatchObject({ po_id: 'po1' });
    expect(JSON.stringify(h.receipts.draftReceiptFromForm.mock.calls)).not.toContain('someone-elses');
  });

  it('says how many lines of the order were not in the form and stay for the next receipt', async () => {
    const h = build();
    const reply = await h.run({ ...good, items: '1) a, 5' }, session(context({ lines: [line(1), line(2), line(3)], shown: 1 })));
    expect(reply.body).toContain('2 more lines of PO-00042 stay on the order');
  });

  it('a warehouse’s only location is used without asking; with none, the person is told what to do', async () => {
    const one = build({ locations: [{ id: 'l1' }] });
    await one.run({ ...good, storage_location: '' });
    expect(one.receipts.draftReceiptFromForm.mock.calls[0][1]).toMatchObject({ storage_location_id: 'l1' });
    const none = build({ locations: [] });
    const reply = await none.run({ ...good, storage_location: '' });
    expect(reply.body).toContain('no storage location yet');
    expect(none.receipts.draftReceiptFromForm).not.toHaveBeenCalled();
  });
});

describe('ReceiveGoodsAnswerHandler: the database has the last word', () => {
  it('a storage location that is not an active one of the order’s warehouse is refused, keeping the other answers and the items as typed', async () => {
    const h = build({ locations: [{ id: 'l2' }] });
    const reply = await h.run(good); // l1 was offered, but is no longer active
    expect(reply.body).toContain('does not belong to the order’s warehouse');
    expect(h.prisma.storageLocation.findMany.mock.calls[0][0].where).toEqual({ shopId: 's1', isActive: true });
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', 'po1', expect.objectContaining({ items: good.items, supplierRef: 'INV-77', remarks: 'by van', storageLocationId: 'l1' }));
    expect(h.receipts.draftReceiptFromForm).not.toHaveBeenCalled();
  });

  it('several locations and none chosen is a problem', async () => {
    const reply = await build().run({ ...good, storage_location: '' });
    expect(reply.body).toContain('Choose a storage location for this warehouse');
  });

  it('an order’s warehouse the person may no longer act in is refused', async () => {
    const h = build();
    const other = { ...(user as object), tenantShopIds: ['s9'] };
    const reply = await h.run(good, session(), other);
    expect(reply.body).toContain('not one you can use');
    expect(h.prisma.storageLocation.findMany).not.toHaveBeenCalled();
  });

  it('when the order changed since the form opened, that is said and a fresh form is opened', async () => {
    const h = build({ result: { clarify: 'Product 1: only 3 left on PO-00042, not 6. The order changed since the form was opened.' } });
    const reply = await h.run(good);
    expect(reply.body).toContain('only 3 left on PO-00042');
    expect(reply).toMatchObject({ flow: { flowKey: 'receive_goods', token: 'tok2' } });
    // The items are not carried over: they were figured against the old order.
    expect(h.form.open.mock.calls[0][4].items).toBeUndefined();
  });

  it('says every problem and opens the form again for the same order with the items exactly as typed', async () => {
    const h = build();
    const reply = await h.run({ ...good, items: '1) a, 50\n2) b, lots' });
    expect(h.receipts.draftReceiptFromForm).not.toHaveBeenCalled();
    expect(reply.body).toContain('• Line 2: the quantity “lots” is not a number');
    expect(reply.body).toContain('• Line 1 (Product 1): only 10 left on the order');
    expect(reply).toMatchObject({ flow: { flowKey: 'receive_goods', token: 'tok2' } });
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', 'po1', expect.objectContaining({ items: '1) a, 50\n2) b, lots' }));
  });

  it('when the form cannot be opened again it says where to start', async () => {
    const reply = await build({ reopen: null }).run({ ...good, items: '' });
    expect(reply.body).toContain('Goods Receipt, then Receive goods');
    expect(reply).not.toHaveProperty('flow');
  });
});

describe('ReceiveGoodsAnswerHandler: who may, and when', () => {
  it('permission and the module are checked now, not when the form was sent', async () => {
    const h = build({ mayReceive: false });
    await expect(h.run(good)).resolves.toEqual({ body: expect.stringContaining('may not receive goods') });
    expect(h.receipts.draftReceiptFromForm).not.toHaveBeenCalled();
  });

  it('a session with no order in it makes nothing', async () => {
    const h = build();
    for (const ctx of [null, {}, { poId: 'po1' }, { poId: 'po1', lines: 'x' }]) await expect(h.run(good, session(ctx))).resolves.toEqual({ body: expect.stringContaining('could not use that form') });
    expect(h.receipts.draftReceiptFromForm).not.toHaveBeenCalled();
  });

  it('lets another failure through: the dispatcher answers it in a line', async () => {
    const h = build();
    h.receipts.draftReceiptFromForm.mockRejectedValue(new Error('database is down'));
    await expect(h.run(good)).rejects.toThrow('database is down');
  });

  it('registers itself under its form key; the menu opens it with an order, so it has no opener by key', () => {
    const h = build();
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.handler.key).toBe('receive_goods');
  });
});
