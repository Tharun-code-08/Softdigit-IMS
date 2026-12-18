import { PurchaseOrderAnswerHandler } from './purchase-order-answer.handler';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['w1', 'w2'], permissions: ['purchase_order:create'] } as never;
const offered = { suppliers: ['sup-1', 'sup-2'], warehouses: ['w1', 'w2'] };
const session = (ctx: unknown = offered) => ({ id: 's1', flowKey: 'purchase_order', context: ctx }) as never;
const good = { supplier: 'sup-1', supplier_name: '', warehouse: 'w1', items: 'Basmati rice 5kg, 10 bags, 380\nSugar 50kg x 3', remarks: 'Urgent' };

function build(options: { mayCreate?: boolean; supplier?: unknown; shop?: unknown; blockers?: boolean; createError?: Error; reopen?: unknown } = {}) {
  const prisma = {
    shop: { findFirst: jest.fn().mockResolvedValue(options.shop === undefined ? { id: 'w1' } : options.shop) },
    supplier: { findFirst: jest.fn().mockResolvedValue(options.supplier === undefined ? { supplierName: 'Anand Foods' } : options.supplier) },
  };
  const typed = { saveTyped: jest.fn().mockResolvedValue(7) };
  const line = { index: 1, name: 'Rice', written: 'Rice', productId: 'p1', label: 'Rice', suggestions: [], isNew: false, unit: 'bag', quantity: 10, rate: 380, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [] };
  // A line with no product and no quantity stops the draft from being approved; a whole one does not.
  const lines = options.blockers ? [{ ...line, productId: null, label: null, quantity: null }] : [line];
  const payload = { reading: true, action: 'purchase_order', version: 1, readingNumber: 7, shop: { id: 'w1', number: '1', name: 'Main' }, poDate: '2026-12-16', supplier: { id: 'sup-1', name: 'Anand Foods' }, remarks: null, lines, requires: [] };
  const drafts = { createFromReading: options.createError ? jest.fn().mockRejectedValue(options.createError) : jest.fn().mockResolvedValue({ taskNumber: 61, summary: '📝 *Purchase order draft*', payload }) };
  const form = {
    mayCreate: jest.fn().mockResolvedValue(options.mayCreate ?? true),
    open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: 'purchase_order', flowId: '1', token: 'tok2', cta: 'New purchase order', screen: 'PURCHASE_ORDER', data: { init_items: 'x' } } } : options.reopen),
  };
  const forms = { register: jest.fn(), registerOpener: jest.fn() };
  const handler = new PurchaseOrderAnswerHandler(prisma as never, typed as never, drafts as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, sess: unknown = session()) => handler.handle({ link, conversation, session: sess, answer, user } as never);
  return { handler, run, prisma, typed, drafts, form, forms };
}

describe('PurchaseOrderAnswerHandler: a good answer becomes the purchase order draft, never an order', () => {
  it('keeps the items as a typed reading, drafts it as a purchase order for the stored supplier and the chosen warehouse, and offers Approve, Edit and Cancel', async () => {
    const h = build();
    const reply = await h.run(good);
    expect(h.typed.saveTyped).toHaveBeenCalledTimes(1);
    const saved = h.typed.saveTyped.mock.calls[0][0];
    expect(saved).toMatchObject({ companyId: 'c1', conversationId: 'conv1', action: 'purchase_order', party: 'Anand Foods', date: null });
    expect(saved.lines.map((l: { name: string; quantity: number | null; rate: number | null }) => [l.name, l.quantity, l.rate])).toEqual([['Basmati rice 5kg', 10, 380], ['Sugar 50kg', 3, null]]);
    expect(h.drafts.createFromReading).toHaveBeenCalledWith(user, 'c1', 'conv1', 7, 'purchase_order', { supplier: 'Anand Foods', shopId: 'w1', remarks: 'Urgent' });
    expect(reply).toMatchObject({ body: expect.stringContaining('Purchase order draft'), buttons: [{ id: 'approve #61' }, { id: 'edit #61' }, { id: 'cancel #61' }], prompt: 'Task #61: approve it?' });
  });

  it('the supplier on the draft is the stored name, read by id in this company, not anything the form carried', async () => {
    const h = build();
    await h.run({ ...good, supplier_name: 'Evil Traders' });
    expect(h.prisma.supplier.findFirst).toHaveBeenCalledWith({ where: { id: 'sup-1', companyId: 'c1', isActive: true }, select: { supplierName: true } });
    expect(h.drafts.createFromReading.mock.calls[0][5]).toMatchObject({ supplier: 'Anand Foods' });
    expect(JSON.stringify(h.typed.saveTyped.mock.calls)).not.toContain('Evil Traders');
  });

  it('a typed supplier is drafted by its name (the draft adds it on approval when the person may), with no lookup', async () => {
    const h = build();
    await h.run({ ...good, supplier: '__other__', supplier_name: 'Ravi Traders' });
    expect(h.prisma.supplier.findFirst).not.toHaveBeenCalled();
    expect(h.drafts.createFromReading.mock.calls[0][5]).toMatchObject({ supplier: 'Ravi Traders' });
  });

  it('a draft that still needs something offers Edit and Cancel, and says so', async () => {
    const h = build({ blockers: true });
    const reply = await h.run({ ...good, items: 'Rice' });
    expect(reply).toMatchObject({ buttons: [{ id: 'fill #61' }, { id: 'edit #61' }, { id: 'cancel #61' }], prompt: 'Task #61 needs a fix first. What next?' });
  });

  it('leaves the remarks out when there are none', async () => {
    const h = build();
    await h.run({ ...good, remarks: '' });
    expect(h.drafts.createFromReading.mock.calls[0][5]).toEqual({ supplier: 'Anand Foods', shopId: 'w1' });
  });

  it('says when the list was cut', async () => {
    const h = build();
    const many = Array.from({ length: 205 }, (_, i) => `I${i},1`).join('\n').slice(0, 4_900);
    const reply = await h.run({ ...good, items: many });
    expect(reply.body).toContain('Only the first 200 lines were read');
  });
});

describe('PurchaseOrderAnswerHandler: the database has the last word', () => {
  const reopened = async (h: ReturnType<typeof build>, answer: Record<string, unknown>) => {
    const reply = await h.run(answer);
    expect(h.drafts.createFromReading).not.toHaveBeenCalled();
    expect(h.typed.saveTyped).not.toHaveBeenCalled();
    return reply;
  };

  it('a warehouse the form offered but the person may not use is refused, keeping the other answers and the items as typed', async () => {
    const h = build();
    const reply = await reopened(h, { ...good, warehouse: 'w3' }); // not offered: caught first
    expect(reply.body).toContain('Choose a warehouse from the list');

    const h2 = build();
    const owner = { ...(user as object), tenantShopIds: ['w2'] };
    const r2 = await h2.handler.handle({ link, conversation, session: session(), answer: good, user: owner } as never);
    expect(r2.body).toContain('not one you can use');
    expect(h2.form.open).toHaveBeenCalledWith(link, owner, 'conv1', expect.objectContaining({ supplierId: 'sup-1', warehouseId: 'w1', items: good.items, remarks: 'Urgent' }));
    expect(h2.typed.saveTyped).not.toHaveBeenCalled();
  });

  it('a supplier that is gone, inactive or from another company is refused', async () => {
    const h = build({ supplier: null });
    const reply = await reopened(h, good);
    expect(reply.body).toContain('supplier is not available');
  });

  it('an inactive warehouse is refused', async () => {
    const reply = await reopened(build({ shop: null }), good);
    expect(reply.body).toContain('warehouse is not available');
  });

  it('says every problem and opens the form again with a new token and the items exactly as typed', async () => {
    const h = build();
    const reply = await reopened(h, { ...good, supplier: 'nope', items: '' });
    expect(reply.body).toContain('• Choose a supplier from the list.');
    expect(reply.body).toContain('• List at least one item');
    expect(reply).toMatchObject({ flow: { flowKey: 'purchase_order', token: 'tok2' } });
  });

  it('when the form cannot be opened again it says where to start', async () => {
    const reply = await reopened(build({ reopen: null }), { ...good, items: '' });
    expect(reply.body).toContain('Purchase Orders, then Create a PO');
    expect(reply).not.toHaveProperty('flow');
  });
});

describe('PurchaseOrderAnswerHandler: who may, and when', () => {
  it('permission and the module are checked now, not when the form was sent', async () => {
    const h = build({ mayCreate: false });
    await expect(h.run(good)).resolves.toEqual({ body: expect.stringContaining('may not create purchase orders') });
    expect(h.typed.saveTyped).not.toHaveBeenCalled();
  });

  it('a refusal the person can act on is said; another failure goes to the dispatcher', async () => {
    const said = await build({ createError: new Error('This person may not make sales documents') }).run(good);
    expect(said.body).toContain('couldn’t make that order');
    await expect(build({ createError: new Error('database is down') }).run(good)).rejects.toThrow('database is down');
  });

  it('registers itself, and opens for the menu by its key', async () => {
    const h = build();
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.handler.key).toBe('purchase_order');
    const [key, opener] = h.forms.registerOpener.mock.calls[0];
    expect(key).toBe('purchase_order');
    await opener({ link, user, conversationId: 'conv9' });
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv9');
  });

  it('opens the live three-screen form in its place when it is on for the company, and the single-screen form when it is not', async () => {
    const h = build();
    const live = { open: jest.fn().mockResolvedValueOnce({ body: 'live form' }).mockResolvedValueOnce(null) };
    const handler = new PurchaseOrderAnswerHandler(h.prisma as never, h.typed as never, h.drafts as never, h.form as never, h.forms as never, live as never);
    handler.onModuleInit();
    const opener = h.forms.registerOpener.mock.calls[0][1];
    expect(await opener({ link, user, conversationId: 'conv9' })).toEqual({ body: 'live form' });
    expect(h.form.open).not.toHaveBeenCalled();
    await opener({ link, user, conversationId: 'conv9' });
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv9');
  });
});
