import { SalesOrderAnswerHandler } from './sales-order-answer.handler';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['shop:write'] } as never;
const offered = { customers: ['cu-1', 'cu-2'], newCustomerShopId: 's1' };
const session = (ctx: unknown = offered) => ({ id: 'sess1', flowKey: 'sales_order', context: ctx }) as never;
const good = { customer: 'cu-1', customer_name: '', items: 'Basmati rice 5kg, 10, 450\nSugar 50kg x 3', remarks: 'Deliver Monday' };

function build(options: { mayCreate?: boolean; customer?: unknown; existing?: unknown; shop?: unknown; blockers?: boolean; createError?: Error; reopen?: unknown } = {}) {
  const prisma = {
    customer: {
      findFirst: jest.fn(async ({ where }: { where: { id?: string } }) => (where.id ? (options.customer === undefined ? { id: 'cu-1', customerName: 'Kumar Stores', shopId: 's2' } : options.customer) : (options.existing ?? null))),
    },
    shop: { findFirst: jest.fn().mockResolvedValue(options.shop === undefined ? { id: 's1' } : options.shop) },
  };
  const typed = { saveTyped: jest.fn().mockResolvedValue(7) };
  const line = { index: 1, name: 'Rice', written: 'Rice', productId: 'p1', label: 'Rice', suggestions: [], isNew: false, unit: 'bag', quantity: 10, rate: 450, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [] };
  const lines = options.blockers ? [{ ...line, productId: null, label: null, quantity: null }] : [line];
  const payload = { reading: true, action: 'sales_order', version: 1, readingNumber: 7, shop: { id: 's2', number: '2', name: 'Shop floor' }, poDate: '2026-12-16', customer: { id: 'cu-1', name: 'Kumar Stores' }, supplier: { id: null, name: null }, remarks: null, lines, requires: [] };
  const drafts = { createFromReading: options.createError ? jest.fn().mockRejectedValue(options.createError) : jest.fn().mockResolvedValue({ taskNumber: 62, summary: '📝 *Sales order draft*', payload }) };
  const form = {
    mayCreate: jest.fn().mockResolvedValue(options.mayCreate ?? true),
    open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: 'sales_order', flowId: '1', token: 'tok2', cta: 'New sales order', screen: 'SALES_ORDER', data: { init_items: 'x' } } } : options.reopen),
  };
  const forms = { register: jest.fn(), registerOpener: jest.fn() };
  const handler = new SalesOrderAnswerHandler(prisma as never, typed as never, drafts as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, sess: unknown = session(), u: unknown = user) => handler.handle({ link, conversation, session: sess, answer, user: u } as never);
  return { handler, run, prisma, typed, drafts, form, forms };
}

describe('SalesOrderAnswerHandler: a good answer becomes the sales order draft, never an order', () => {
  it('keeps the items as a typed reading, drafts it as a sales order for the stored customer in that customer’s warehouse, and offers Approve, Edit and Cancel', async () => {
    const h = build();
    const reply = await h.run(good);
    const saved = h.typed.saveTyped.mock.calls[0][0];
    expect(saved).toMatchObject({ companyId: 'c1', conversationId: 'conv1', action: 'sales_order', party: 'Kumar Stores', date: null });
    expect(saved.lines.map((l: { name: string; quantity: number | null; rate: number | null }) => [l.name, l.quantity, l.rate])).toEqual([['Basmati rice 5kg', 10, 450], ['Sugar 50kg', 3, null]]);
    // The warehouse is the customer's own (s2), not the person's home shop (s1).
    expect(h.drafts.createFromReading).toHaveBeenCalledWith(user, 'c1', 'conv1', 7, 'sales_order', { customer: 'Kumar Stores', customerId: 'cu-1', shopId: 's2', remarks: 'Deliver Monday' });
    expect(reply).toMatchObject({ body: expect.stringContaining('Sales order draft'), buttons: [{ id: 'approve #62' }, { id: 'edit #62' }, { id: 'cancel #62' }], prompt: 'Task #62: approve it?' });
  });

  it('the customer is read by id as an active customer of a shop this person may act in, in their company; the name is the stored one', async () => {
    const h = build();
    await h.run({ ...good, customer_name: 'Evil Stores' });
    expect(h.prisma.customer.findFirst).toHaveBeenCalledWith({ where: { id: 'cu-1', isActive: true, shopId: { in: ['s1', 's2'] }, shop: { companyId: 'c1', isActive: true } }, select: { id: true, customerName: true, shopId: true } });
    expect(JSON.stringify(h.typed.saveTyped.mock.calls)).not.toContain('Evil Stores');
  });

  it('a typed customer is looked up by name in the warehouse the form named: one that exists is that customer, one that does not is drafted by name (added on approval)', async () => {
    const known = build({ existing: { id: 'cu-9', customerName: 'Selvi Mart' } });
    await known.run({ ...good, customer: '__other__', customer_name: 'selvi mart' });
    expect(known.drafts.createFromReading.mock.calls[0][5]).toMatchObject({ customer: 'Selvi Mart', customerId: 'cu-9', shopId: 's1' });
    const fresh = build();
    await fresh.run({ ...good, customer: '__other__', customer_name: 'Ravi Stores' });
    const options = fresh.drafts.createFromReading.mock.calls[0][5];
    expect(options).toEqual({ customer: 'Ravi Stores', shopId: 's1', remarks: 'Deliver Monday' });
    expect(options).not.toHaveProperty('customerId');
  });

  it('a draft that still needs something offers Edit and Cancel, and says so', async () => {
    const reply = await build({ blockers: true }).run({ ...good, items: 'Rice' });
    expect(reply).toMatchObject({ buttons: [{ id: 'fill #62' }, { id: 'edit #62' }, { id: 'cancel #62' }], prompt: 'Task #62 needs a fix first. What next?' });
  });

  it('leaves the remarks out when there are none, and says when the list was cut', async () => {
    const h = build();
    await h.run({ ...good, remarks: '' });
    expect(h.drafts.createFromReading.mock.calls[0][5]).not.toHaveProperty('remarks');
    const many = Array.from({ length: 205 }, (_, i) => `I${i},1`).join('\n').slice(0, 4_900);
    expect((await build().run({ ...good, items: many })).body).toContain('Only the first 200 lines were read');
  });
});

describe('SalesOrderAnswerHandler: the database has the last word', () => {
  it('a customer that is gone, inactive, or in a shop the person may not use is refused, and the form opens again with the items as typed', async () => {
    const h = build({ customer: null });
    const reply = await h.run(good);
    expect(h.typed.saveTyped).not.toHaveBeenCalled();
    expect(reply.body).toContain('That customer is not available');
    expect(reply).toMatchObject({ flow: { flowKey: 'sales_order', token: 'tok2' } });
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', expect.objectContaining({ customerId: 'cu-1', items: good.items, remarks: 'Deliver Monday' }));
  });

  it('a new customer cannot go to a warehouse the person may not use, or one that is no longer there', async () => {
    const typedAnswer = { ...good, customer: '__other__', customer_name: 'Ravi Stores' };
    const outside = build();
    expect((await outside.run(typedAnswer, session({ customers: [], newCustomerShopId: 's9' }))).body).toContain('cannot be added from here');
    const gone = build({ shop: null });
    expect((await gone.run(typedAnswer)).body).toContain('That warehouse is not available');
    expect(gone.drafts.createFromReading).not.toHaveBeenCalled();
  });

  it('says every problem and opens the form again with the other answers kept', async () => {
    const h = build();
    const reply = await h.run({ customer: 'zzz', items: '', remarks: 'by van' });
    expect(reply.body).toContain('• Choose a customer from the list.');
    expect(reply.body).toContain('• List at least one item');
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', { remarks: 'by van' });
    expect(h.drafts.createFromReading).not.toHaveBeenCalled();
  });

  it('when the form cannot be opened again it says where to start', async () => {
    const reply = await build({ reopen: null }).run({ ...good, items: '' });
    expect(reply.body).toContain('Sales Orders, then Create a sales order');
    expect(reply).not.toHaveProperty('flow');
  });
});

describe('SalesOrderAnswerHandler: who may, and what goes wrong', () => {
  it('permission and the module are checked now, not when the form was sent', async () => {
    const h = build({ mayCreate: false });
    await expect(h.run(good)).resolves.toEqual({ body: expect.stringContaining('may not create sales orders') });
    expect(h.typed.saveTyped).not.toHaveBeenCalled();
  });

  it('a refusal the person can act on is said; any other failure goes to the dispatcher', async () => {
    const said = await build({ createError: new Error('This person may not make sales documents') }).run(good);
    expect(said.body).toContain('I couldn’t make that order. This person may not make sales documents');
    await expect(build({ createError: new Error('database is down') }).run(good)).rejects.toThrow('database is down');
  });

  it('registers itself and its opener under its form key', () => {
    const h = build();
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.forms.registerOpener).toHaveBeenCalledWith('sales_order', expect.any(Function));
    expect(h.handler.key).toBe('sales_order');
  });
});
