import { CustomerReturnAnswerHandler, StockCountAnswerHandler, SupplierReturnAnswerHandler } from './list-document-handlers';
import { LIST_DOCS, type ListDocKind } from './list-document';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['shop:write'] } as never;

const HANDLERS = { stock_count: StockCountAnswerHandler, customer_return: CustomerReturnAnswerHandler, supplier_return: SupplierReturnAnswerHandler } as const;
const OFFER = { stock_count: { warehouses: ['s1', 's2'] }, customer_return: { parties: ['cu-1'] }, supplier_return: { parties: ['su-1'], warehouses: ['s1', 's2'] } } as const;
const GOOD = {
  stock_count: { warehouse: 's2', items: 'Basmati rice 5kg, 42', remarks: 'Monday' },
  customer_return: { customer: 'cu-1', items: 'Basmati rice 5kg, 3', remarks: 'Monday' },
  supplier_return: { supplier: 'su-1', warehouse: 's2', items: 'Basmati rice 5kg, 3', remarks: 'Monday' },
} as const;

function build(kind: ListDocKind, options: { mayCreate?: boolean; customer?: unknown; supplier?: unknown; shop?: unknown; blockers?: boolean; createError?: Error; reopen?: unknown } = {}) {
  const prisma = {
    customer: { findFirst: jest.fn().mockResolvedValue(options.customer === undefined ? { id: 'cu-1', customerName: 'Kumar Stores', shopId: 's2' } : options.customer) },
    supplier: { findFirst: jest.fn().mockResolvedValue(options.supplier === undefined ? { supplierName: 'Anand Foods' } : options.supplier) },
    shop: { findFirst: jest.fn().mockResolvedValue(options.shop === undefined ? { id: 's2' } : options.shop) },
  };
  const typed = { saveTyped: jest.fn().mockResolvedValue(7) };
  const line = { index: 1, name: 'Rice', written: 'Rice', productId: 'p1', label: 'Rice', suggestions: [], isNew: false, unit: 'bag', quantity: 3, rate: 50, rateFromCatalog: true, sellingPrice: null, removed: false, removedWhy: null, doubts: [] };
  const lines = options.blockers ? [{ ...line, productId: null, label: null, quantity: null }] : [line];
  const payload = { reading: true, action: LIST_DOCS[kind].action, version: 1, readingNumber: 7, shop: { id: 's2', number: '2', name: 'Shop floor' }, poDate: '2026-12-16', customer: { id: 'cu-1', name: 'Kumar Stores' }, supplier: { id: 'su-1', name: 'Anand Foods' }, remarks: null, lines, requires: [] };
  const drafts = { createFromReading: options.createError ? jest.fn().mockRejectedValue(options.createError) : jest.fn().mockResolvedValue({ taskNumber: 63, summary: '📝 *draft*', payload }) };
  const form = {
    mayCreate: jest.fn().mockResolvedValue(options.mayCreate ?? true),
    open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: kind, flowId: '1', token: 'tok2', cta: 'x', screen: 'S', data: { init_items: 'x' } } } : options.reopen),
  };
  const forms = { register: jest.fn(), registerOpener: jest.fn() };
  const handler = new HANDLERS[kind](prisma as never, typed as never, drafts as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, ctx: unknown = OFFER[kind]) => handler.handle({ link, conversation, session: { id: 's', flowKey: kind, context: ctx } as never, answer, user } as never);
  return { handler, run, prisma, typed, drafts, form, forms };
}

describe.each(Object.keys(HANDLERS) as ListDocKind[])('the %s handler', (kind) => {
  const spec = LIST_DOCS[kind];
  const good = GOOD[kind] as Record<string, unknown>;

  it('keeps the items as a typed reading and drafts them as this kind, in the right warehouse, with Approve, Edit and Cancel', async () => {
    const h = build(kind);
    const reply = await h.run(good);
    const saved = h.typed.saveTyped.mock.calls[0][0];
    expect(saved).toMatchObject({ companyId: 'c1', conversationId: 'conv1', action: spec.action, date: null, party: spec.party === 'customer' ? 'Kumar Stores' : spec.party === 'supplier' ? 'Anand Foods' : null });
    expect(saved.lines.map((l: { name: string; quantity: number | null }) => [l.name, l.quantity])).toEqual([['Basmati rice 5kg', kind === 'stock_count' ? 42 : 3]]);
    const options = h.drafts.createFromReading.mock.calls[0][5];
    expect(h.drafts.createFromReading).toHaveBeenCalledWith(user, 'c1', 'conv1', 7, spec.action, expect.any(Object));
    // The warehouse is the customer's own for a customer return, the chosen one otherwise.
    expect(options.shopId).toBe('s2');
    expect(options.remarks).toBe('Monday');
    if (spec.party === 'customer') expect(options).toMatchObject({ customer: 'Kumar Stores', customerId: 'cu-1' });
    if (spec.party === 'supplier') expect(options).toMatchObject({ supplier: 'Anand Foods' });
    if (!spec.party) expect(options).not.toHaveProperty('customer');
    expect(reply).toMatchObject({ body: '📝 *draft*', buttons: [{ id: 'approve #63' }, { id: 'edit #63' }, { id: 'cancel #63' }], prompt: 'Task #63: approve it?' });
  });

  it('a draft that still needs something offers Edit and Cancel, and says so', async () => {
    const reply = await build(kind, { blockers: true }).run({ ...good, items: 'Rice' });
    expect(reply).toMatchObject({ buttons: [{ id: 'fill #63' }, { id: 'edit #63' }, { id: 'cancel #63' }], prompt: 'Task #63 needs a fix first. What next?' });
  });

  it('permission and the module are checked now, not when the form was sent', async () => {
    const h = build(kind, { mayCreate: false });
    await expect(h.run(good)).resolves.toEqual({ body: expect.stringContaining('may not make a') });
    expect(h.form.mayCreate).toHaveBeenCalledWith(kind, user);
    expect(h.typed.saveTyped).not.toHaveBeenCalled();
  });

  it('says every problem in the answer, and opens the form again for this kind with the rest kept', async () => {
    const h = build(kind);
    const reply = await h.run({ ...good, items: '', ...(spec.party ? { [spec.party]: 'zzz' } : { warehouse: 'zzz' }) });
    expect(reply.body).toContain('I couldn’t use the form:');
    expect(reply.body).toContain('• List at least one item');
    expect(h.form.open).toHaveBeenCalledWith(kind, link, user, 'conv1', expect.objectContaining({ remarks: 'Monday' }));
    expect(h.drafts.createFromReading).not.toHaveBeenCalled();
    expect((await build(kind, { reopen: null }).run({ ...good, items: '' })).body).toContain(spec.menuPath);
  });

  it('a refusal the person can act on is said, any other failure goes to the dispatcher, and a long list says it was cut', async () => {
    expect((await build(kind, { createError: new Error('This person may not count stock') }).run(good)).body).toContain(`I couldn’t make that ${spec.noun}. This person may not count stock`);
    await expect(build(kind, { createError: new Error('database is down') }).run(good)).rejects.toThrow('database is down');
    const many = Array.from({ length: 205 }, (_, i) => `I${i},1`).join('\n').slice(0, 4_900);
    expect((await build(kind).run({ ...good, items: many })).body).toContain(`Only the first 200 lines were read. Send the rest as another ${spec.noun}.`);
  });

  it('registers itself and its opener under its own form key, opening that kind', async () => {
    const h = build(kind);
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.handler.key).toBe(kind);
    const opener = h.forms.registerOpener.mock.calls[0];
    expect(opener[0]).toBe(kind);
    await opener[1]({ link, user, conversationId: 'conv1' });
    expect(h.form.open).toHaveBeenCalledWith(kind, link, user, 'conv1');
  });
});

describe('the database has the last word', () => {
  it('a customer that is gone or in a shop the person may not use is refused; the form opens again without it', async () => {
    const h = build('customer_return', { customer: null });
    const reply = await h.run(GOOD.customer_return);
    expect(h.prisma.customer.findFirst).toHaveBeenCalledWith({ where: { id: 'cu-1', isActive: true, shopId: { in: ['s1', 's2'] }, shop: { companyId: 'c1', isActive: true } }, select: { id: true, customerName: true, shopId: true } });
    expect(reply.body).toContain('That customer is not available');
    expect(h.typed.saveTyped).not.toHaveBeenCalled();
    expect(h.form.open.mock.calls[0][4]).toMatchObject({ partyId: 'cu-1', items: 'Basmati rice 5kg, 3' });
  });

  it('a supplier is read by id in the person’s company and the warehouse is read again; either missing is refused', async () => {
    const h = build('supplier_return');
    await h.run(GOOD.supplier_return);
    expect(h.prisma.supplier.findFirst).toHaveBeenCalledWith({ where: { id: 'su-1', companyId: 'c1', isActive: true }, select: { supplierName: true } });
    expect(h.prisma.shop.findFirst).toHaveBeenCalledWith({ where: { id: 's2', companyId: 'c1', isActive: true }, select: { id: true } });
    const noSupplier = build('supplier_return', { supplier: null });
    expect((await noSupplier.run(GOOD.supplier_return)).body).toContain('That supplier is not available');
    const noShop = build('supplier_return', { shop: null });
    expect((await noShop.run(GOOD.supplier_return)).body).toContain('That warehouse is not available to you');
    expect(noShop.prisma.supplier.findFirst).not.toHaveBeenCalled();
  });

  it('a count’s warehouse is read again; gone is refused', async () => {
    const h = build('stock_count', { shop: null });
    expect((await h.run(GOOD.stock_count)).body).toContain('That warehouse is not available to you');
    expect(h.typed.saveTyped).not.toHaveBeenCalled();
  });

  it('a name typed next to the form’s fields is never used: only the stored name goes on the draft', async () => {
    const h = build('customer_return');
    await h.run({ ...GOOD.customer_return, customer_name: 'Evil Stores', party: 'x' });
    expect(JSON.stringify(h.typed.saveTyped.mock.calls)).not.toContain('Evil Stores');
  });
});
