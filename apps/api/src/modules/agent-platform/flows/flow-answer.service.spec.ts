import { FlowAnswerService, SESSION_PROBLEM_REPLY } from './flow-answer.service';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const offered = { categories: ['General', 'Rice & Grains'], units: ['NOS', 'PKT'], gst: ['0', '5', '18'], warehouses: ['w1', 'w2', 'w3'], locations: ['l1', 'l2', 'l3'] };
const session = (over: Record<string, unknown> = {}) => ({ id: 's1', companyId: 'c1', userId: 'u1', flowKey: 'add_product', context: offered, ...over }) as never;
const good = { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', unit: 'PKT', selling_price: '450', purchase_price: '380', gst_rate: '5', hsn_code: '10063010', warehouse: 'w1', storage_location: 'l1', opening_stock: '24' };

function build(options: { user?: unknown; accessible?: string[]; shop?: unknown; locations?: unknown[]; missing?: string | null; moduleOn?: boolean; reopen?: unknown; draft?: unknown } = {}) {
  const user = options.user === undefined ? { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: options.accessible ?? ['w1', 'w2', 'w3'], permissions: ['product:write'] } : options.user;
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
  const prisma = {
    shop: { findFirst: jest.fn().mockResolvedValue(options.shop === undefined ? { shopName: 'Main warehouse' } : options.shop) },
    storageLocation: { findMany: jest.fn().mockResolvedValue(options.locations ?? [{ id: 'l1', code: 'A', name: 'Rack A' }, { id: 'l2', code: 'B', name: null }]) },
  };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'product:write' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const catalog = { draftCreateProduct: jest.fn().mockResolvedValue(options.draft ?? { task_number: 18, summary: '🆕 *New product draft*\nName: Premium Basmati Rice 5kg' }) };
  const form = { open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: 'add_product', flowId: '1', token: 'tok2', cta: 'Add product', screen: 'ADD_PRODUCT', data: { init_name: 'x' } } } : options.reopen) };
  const service = new FlowAnswerService(links as never, prisma as never, modules as never, registry as never, catalog as never, form as never);
  return { service, links, prisma, modules, catalog, form };
}

afterEach(() => jest.restoreAllMocks());

describe('FlowAnswerService: a good answer becomes the product draft, never a product', () => {
  it('drafts it through the existing product draft, with the names for the summary, and offers Approve and Cancel for that task', async () => {
    const h = build();
    const reply = await h.service.handle(link, conversation, session(), good);
    expect(h.catalog.draftCreateProduct).toHaveBeenCalledTimes(1);
    const [ctx, input] = h.catalog.draftCreateProduct.mock.calls[0];
    expect(ctx).toMatchObject({ companyId: 'c1', conversationId: 'conv1', linkId: 'link1' });
    expect(input).toEqual({
      description: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', uom: 'PKT', selling_price: 450, purchase_price: 380, gst_rate: 5, brand: 'India Gate', hsn_code: '10063010',
      shop_id: 'w1', storage_location_id: 'l1', opening_stock: 24, warehouse_label: 'Main warehouse', storage_location_label: 'Rack A',
    });
    expect(reply).toMatchObject({ body: expect.stringContaining('New product draft'), buttons: [{ id: 'approve #18' }, { id: 'cancel #18' }], prompt: 'Task #18: approve it?' });
    expect(h.form.open).not.toHaveBeenCalled();
  });

  it('a warehouse’s only location is used without asking', async () => {
    const h = build({ locations: [{ id: 'l1', code: 'A', name: 'Rack A' }] });
    await h.service.handle(link, conversation, session(), { ...good, storage_location: '' });
    expect(h.catalog.draftCreateProduct.mock.calls[0][1]).toMatchObject({ storage_location_id: 'l1', storage_location_label: 'Rack A' });
  });

  it('a warehouse with no location needs none', async () => {
    const h = build({ locations: [] });
    await h.service.handle(link, conversation, session(), { ...good, storage_location: 'none' });
    expect(h.catalog.draftCreateProduct.mock.calls[0][1]).not.toHaveProperty('storage_location_id');
  });
});

describe('FlowAnswerService: the database has the last word', () => {
  const reopened = async (h: ReturnType<typeof build>, answer: Record<string, unknown>) => {
    const reply = await h.service.handle(link, conversation, session(), answer);
    expect(h.catalog.draftCreateProduct).not.toHaveBeenCalled();
    return reply;
  };

  it('a warehouse the form offered but the person may not use is refused (their shops are checked again)', async () => {
    const h = build({ accessible: ['w2', 'w3'] });
    const reply = await reopened(h, good);
    expect(reply.body).toContain('not one you can use');
    expect(h.prisma.storageLocation.findMany).not.toHaveBeenCalled();
  });

  it('a storage location of another warehouse is refused, even though the form offered it', async () => {
    const h = build();
    const reply = await reopened(h, { ...good, storage_location: 'l3' });
    expect(reply.body).toContain('does not belong to the warehouse you chose');
    expect(h.prisma.storageLocation.findMany.mock.calls[0][0].where).toEqual({ shopId: 'w1', isActive: true });
  });

  it('a warehouse with several locations needs one chosen', async () => {
    const h = build();
    const reply = await reopened(h, { ...good, storage_location: '' });
    expect(reply.body).toContain('Choose a storage location for this warehouse');
  });

  it('an inactive or missing warehouse is refused', async () => {
    const reply = await reopened(build({ shop: null }), good);
    expect(reply.body).toContain('not available');
  });

  it('says every problem, and opens the form again with the answers that were fine', async () => {
    const h = build();
    const reply = await reopened(h, { ...good, name: 'x', selling_price: 'abc', category: 'Weapons' });
    expect(reply.body).toContain('couldn’t use the form');
    expect(reply.body).toContain('• Product name is required');
    expect(reply.body).toContain('• Selling price must be a number');
    expect(reply.body).toContain('• Choose a category from the list.');
    expect(reply.body).toContain('answers kept');
    expect(reply).toMatchObject({ flow: { flowKey: 'add_product', token: 'tok2' } });
    expect(h.form.open).toHaveBeenCalledWith(link, expect.anything(), 'conv1', expect.objectContaining({ unit: 'PKT', gstRate: 5, warehouseId: 'w1', purchasePrice: 380 }));
    const prefill = h.form.open.mock.calls[0][3];
    expect(prefill).not.toHaveProperty('name');
    expect(prefill).not.toHaveProperty('sellingPrice');
  });

  it('keeps every answer when only the place was wrong', async () => {
    const h = build();
    await reopened(h, { ...good, storage_location: 'l3' });
    expect(h.form.open.mock.calls[0][3]).toMatchObject({ name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', sellingPrice: 450, purchasePrice: 380, gstRate: 5, warehouseId: 'w1', openingStock: 24 });
  });

  it('when the form cannot be opened again it says where to start', async () => {
    const h = build({ reopen: null });
    const reply = await reopened(h, { ...good, name: '' });
    expect(reply.body).toContain('start again from the menu');
    expect(reply).not.toHaveProperty('flow');
  });
});

describe('FlowAnswerService: who may, and when', () => {
  it('a person whose account is no longer active gets nothing made', async () => {
    const h = build({ user: null });
    await expect(h.service.handle(link, conversation, session(), good)).resolves.toEqual({ body: expect.stringContaining('no longer active') });
    expect(h.catalog.draftCreateProduct).not.toHaveBeenCalled();
  });

  it('permission and the products module are checked now, not when the form was sent', async () => {
    const lost = build({ missing: 'product:write' });
    await expect(lost.service.handle(link, conversation, session(), good)).resolves.toEqual({ body: expect.stringContaining('may not add products') });
    const off = build({ moduleOn: false });
    await expect(off.service.handle(link, conversation, session(), good)).resolves.toEqual({ body: expect.stringContaining('switched off') });
    expect(lost.catalog.draftCreateProduct).not.toHaveBeenCalled();
    expect(off.catalog.draftCreateProduct).not.toHaveBeenCalled();
  });

  it('a form of a kind it does not know makes nothing', async () => {
    const h = build();
    await expect(h.service.handle(link, conversation, session({ flowKey: 'something_else' }), good)).resolves.toEqual({ body: expect.stringContaining('try again from the menu') });
    expect(h.catalog.draftCreateProduct).not.toHaveBeenCalled();
  });

  it('never throws: a failure is answered in a line', async () => {
    const h = build();
    h.catalog.draftCreateProduct.mockRejectedValue(new Error('database is down'));
    await expect(h.service.handle(link, conversation, session(), good)).resolves.toEqual({ body: expect.stringContaining('could not use that form') });
  });

  it('a draft that could not be made says why', async () => {
    const h = build({ draft: { clarify: 'Product code X already exists.' } });
    await expect(h.service.handle(link, conversation, session(), good)).resolves.toEqual({ body: 'Product code X already exists.' });
  });

  it('an old session with no record of what was offered is still checked against the database', async () => {
    const h = build({ accessible: ['w2'] });
    const reply = await h.service.handle(link, conversation, session({ context: null }), good);
    expect(reply.body).toContain('not one you can use');
  });
});

describe('what a person is told when a form cannot be taken', () => {
  it('speaks only when it helps: not for a repeat, and not for another number', () => {
    expect(SESSION_PROBLEM_REPLY.unknown).toContain('start again');
    expect(SESSION_PROBLEM_REPLY.expired).toContain('too long');
    expect(SESSION_PROBLEM_REPLY.cancelled).toContain('newer form');
    expect(SESSION_PROBLEM_REPLY.used).toBeNull();
    expect(SESSION_PROBLEM_REPLY.other_number).toBeNull();
  });
});
