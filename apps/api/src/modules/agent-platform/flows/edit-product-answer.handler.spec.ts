import { NotFoundException } from '@nestjs/common';
import { EditProductAnswerHandler } from './edit-product-answer.handler';
import { EditProductFormService } from './edit-product-form.service';
import { FlowFormRegistry } from './flow-form';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', permissions: ['product:write'] } as never;

const before = { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', sellingPrice: 450, purchasePrice: 380, gstRate: 5, hsnCode: '10063010', active: true };
const context = (over: Record<string, unknown> = {}) => ({ productId: 'p1', categories: ['General', 'Rice & Grains'], gst: ['0', '5', '18'], before, ...over });
const session = (ctx: unknown = context()) => ({ id: 's1', flowKey: 'edit_product', context: ctx }) as never;
const unchanged = { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', selling_price: '450', purchase_price: '380', gst_rate: '5', hsn_code: '10063010', status: 'active' };
const current = (over: Record<string, unknown> = {}) => ({ id: 'p1', description: 'Premium Basmati Rice 5kg', productCode: 'RICE0012', category: 'Rice & Grains', brand: 'India Gate', hsnCode: '10063010', sellingPrice: '450.00', purchasePrice: '380.00', gstRate: '5.00', isActive: true, ...over });

function build(options: { mayEdit?: boolean; current?: unknown; getError?: Error; reopen?: unknown; draft?: unknown } = {}) {
  const products = { get: options.getError ? jest.fn().mockRejectedValue(options.getError) : jest.fn().mockResolvedValue(options.current ?? current()) };
  const catalog = { draftUpdateProduct: jest.fn().mockResolvedValue(options.draft ?? { task_number: 44, summary: '✏️ *Product update draft*\n- Sell price: ₹450 → ₹470' }) };
  const formService = new EditProductFormService(products as never, {} as never, {} as never, {} as never, {} as never, { get: () => '1' } as never);
  const form = {
    mayEdit: jest.fn().mockResolvedValue(options.mayEdit ?? true),
    before: formService.before.bind(formService),
    open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: 'edit_product', flowId: '1', token: 'tok2', cta: 'Edit product', screen: 'EDIT_PRODUCT', data: { init_name: 'x' } } } : options.reopen),
  };
  const forms = { register: jest.fn() };
  const handler = new EditProductAnswerHandler(products as never, catalog as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, sess: unknown = session()) => handler.handle({ link, conversation, session: sess, answer, user } as never);
  return { handler, run, products, catalog, form, forms };
}

describe('EditProductAnswerHandler: only what the person changed becomes a draft', () => {
  it('drafts the update with the product from the session and only the changed field, and offers Approve and Cancel', async () => {
    const h = build();
    const reply = await h.run({ ...unchanged, selling_price: '470' });
    expect(h.catalog.draftUpdateProduct).toHaveBeenCalledTimes(1);
    const [ctx, input] = h.catalog.draftUpdateProduct.mock.calls[0];
    expect(ctx).toMatchObject({ companyId: 'c1', conversationId: 'conv1', linkId: 'link1' });
    expect(input).toEqual({ product_id: 'p1', selling_price: 470 });
    expect(reply).toMatchObject({ body: expect.stringContaining('Product update draft'), buttons: [{ id: 'approve #44' }, { id: 'cancel #44' }], prompt: 'Task #44: approve it?' });
  });

  it('several changes become one draft', async () => {
    const h = build();
    await h.run({ ...unchanged, name: 'Basmati Rice 5kg', gst_rate: '18', status: 'inactive', brand: 'Daawat', hsn_code: '1006' });
    expect(h.catalog.draftUpdateProduct.mock.calls[0][1]).toEqual({ product_id: 'p1', description: 'Basmati Rice 5kg', gst_rate: 18, is_active: false, brand: 'Daawat', hsn_code: '1006' });
  });

  it('nothing changed makes no draft, and says so', async () => {
    const h = build();
    await expect(h.run(unchanged)).resolves.toEqual({ body: expect.stringContaining('Nothing was changed') });
    expect(h.catalog.draftUpdateProduct).not.toHaveBeenCalled();
  });

  it('the product is the one in the session: a product id inside the answer is ignored', async () => {
    const h = build();
    await h.run({ ...unchanged, selling_price: '470', product_id: 'someone-elses', productId: 'x' });
    expect(h.catalog.draftUpdateProduct.mock.calls[0][1]).toMatchObject({ product_id: 'p1' });
    expect(JSON.stringify(h.catalog.draftUpdateProduct.mock.calls)).not.toContain('someone-elses');
    expect(h.products.get).toHaveBeenCalledWith(user, 'p1');
  });

  it('a change somebody else made meanwhile is not undone by a field the person left alone, and a field they changed that moved is said', async () => {
    // The person saw 450 and left it; the product is 500 now. They changed only the name.
    const h = build({ current: current({ sellingPrice: '500.00' }) });
    await h.run({ ...unchanged, name: 'New name' });
    expect(h.catalog.draftUpdateProduct.mock.calls[0][1]).toEqual({ product_id: 'p1', description: 'New name' });

    // They changed the price, and it had moved from what they saw: the draft goes ahead, with a warning.
    const moved = build({ current: current({ sellingPrice: '500.00' }) });
    const reply = await moved.run({ ...unchanged, selling_price: '470' });
    expect(reply.body).toContain('selling price of this product changed since you opened the form');
  });

  it('a brand or an HSN code left empty is said, never silently ignored', async () => {
    const h = build();
    const reply = await h.run({ ...unchanged, selling_price: '470', brand: '', hsn_code: '' });
    expect(h.catalog.draftUpdateProduct.mock.calls[0][1]).toEqual({ product_id: 'p1', selling_price: 470 });
    expect(reply.body).toContain('Brand: it can be changed here but not emptied');
    expect(reply.body).toContain('HSN code: it can be changed here but not emptied');
    const nothing = await build().run({ ...unchanged, brand: '' });
    expect(nothing.body).toContain('Nothing was changed');
    expect(nothing.body).toContain('Brand');
  });
});

describe('EditProductAnswerHandler: problems, and who may', () => {
  it('says every problem and opens the form again for the same product with the answers that were fine', async () => {
    const h = build();
    const reply = await h.run({ ...unchanged, selling_price: 'abc', category: 'Weapons' });
    expect(h.catalog.draftUpdateProduct).not.toHaveBeenCalled();
    expect(reply.body).toContain('• Selling price must be a number');
    expect(reply.body).toContain('• Choose a category from the list.');
    expect(reply).toMatchObject({ flow: { flowKey: 'edit_product', token: 'tok2' } });
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', 'p1', expect.objectContaining({ name: 'Premium Basmati Rice 5kg', purchasePrice: 380 }));
  });

  it('when the form cannot be opened again it says how to start', async () => {
    const h = build({ reopen: null });
    const reply = await h.run({ ...unchanged, name: '' });
    expect(reply.body).toContain('type *edit product*');
    expect(reply).not.toHaveProperty('flow');
  });

  it('permission and the module are checked now, not when the form was sent', async () => {
    const h = build({ mayEdit: false });
    await expect(h.run({ ...unchanged, selling_price: '470' })).resolves.toEqual({ body: expect.stringContaining('may not edit products') });
    expect(h.catalog.draftUpdateProduct).not.toHaveBeenCalled();
    expect(h.products.get).not.toHaveBeenCalled();
  });

  it('a product that is gone, or no longer theirs, is said in a line', async () => {
    const h = build({ getError: new NotFoundException() });
    await expect(h.run({ ...unchanged, selling_price: '470' })).resolves.toEqual({ body: 'I couldn’t find that product any more.' });
    expect(h.catalog.draftUpdateProduct).not.toHaveBeenCalled();
  });

  it('a session with no product in it makes nothing', async () => {
    const h = build();
    for (const ctx of [null, {}, { productId: 'p1' }]) await expect(h.run(unchanged, session(ctx))).resolves.toEqual({ body: expect.stringContaining('could not use that form') });
    expect(h.catalog.draftUpdateProduct).not.toHaveBeenCalled();
  });

  it('a draft that could not be made says why', async () => {
    const h = build({ draft: { clarify: 'No changes.' } });
    await expect(h.run({ ...unchanged, selling_price: '470' })).resolves.toEqual({ body: 'No changes.' });
  });

  it('lets another failure through: the dispatcher answers it in a line', async () => {
    const h = build({ getError: new Error('database is down') });
    await expect(h.run({ ...unchanged, selling_price: '470' })).rejects.toThrow('database is down');
  });

  it('registers itself under its form key when the app starts', () => {
    const h = build();
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.handler.key).toBe('edit_product');
    const registry = new FlowFormRegistry();
    registry.register(h.handler);
    expect(registry.get('edit_product')).toBe(h.handler);
  });
});
