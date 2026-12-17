import { NotFoundException } from '@nestjs/common';
import { EDIT_PRODUCT_FLOW_JSON } from './edit-product.flow';
import { EditProductFormService } from './edit-product-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', permissions: ['product:write'] } as never;

const product = (over: Record<string, unknown> = {}) => ({ id: 'p1', description: 'Premium Basmati Rice 5kg', productCode: 'RICE0012', category: 'Rice & Grains', brand: 'India Gate', hsnCode: '10063010', sellingPrice: '450.00', purchasePrice: '380.00', gstRate: '5.00', isActive: true, ...over });

function build(options: { flowId?: string | null; mode?: string; missing?: string | null; moduleOn?: boolean; product?: unknown; getError?: Error; categories?: Array<{ name: string }> } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_EDIT_PRODUCT_ID: options.flowId === null ? undefined : (options.flowId ?? '555'), WHATSAPP_FLOWS_MODE: options.mode };
  const products = { get: options.getError ? jest.fn().mockRejectedValue(options.getError) : jest.fn().mockResolvedValue(options.product ?? product()) };
  const categories = { list: jest.fn().mockResolvedValue(options.categories ?? [{ name: 'General' }, { name: 'Rice & Grains' }]) };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-e', sessionId: 'sess', expiresAt: new Date() }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'product:write' }) };
  const missing = jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new EditProductFormService(products as never, categories as never, sessions as never, modules as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, products, categories, sessions, modules, missing, registry };
}

afterEach(() => jest.restoreAllMocks());

describe('EditProductFormService.open', () => {
  it('is not offered until its Flow id is set, to someone who may not edit products, or when the module is off; nothing is read', async () => {
    for (const options of [{ flowId: null }, { missing: 'product:write' }, { moduleOn: false }]) {
      jest.restoreAllMocks();
      const h = build(options);
      await expect(h.service.open(link, user, 'conv1', 'p1')).resolves.toBeNull();
      expect(h.products.get).not.toHaveBeenCalled();
      expect(h.sessions.open).not.toHaveBeenCalled();
    }
    expect(build({ flowId: null }).service.isAvailable('c1')).toBe(false);
  });

  it('asks the update permission, not the add one', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1', 'p1');
    expect(h.registry.get).toHaveBeenCalledWith('update_product');
  });

  it('a product that is not theirs, or is gone, is said in a line: the products service decides, as that person', async () => {
    const h = build({ getError: new NotFoundException('Product not found') });
    await expect(h.service.open(link, user, 'conv1', 'p-other')).resolves.toEqual({ body: 'I couldn’t find that product any more.' });
    expect(h.products.get).toHaveBeenCalledWith(user, 'p-other');
    expect(h.sessions.open).not.toHaveBeenCalled();
  });

  it('another failure is not hidden', async () => {
    await expect(build({ getError: new Error('database is down') }).service.open(link, user, 'conv1', 'p1')).rejects.toThrow('database is down');
  });

  it('fills the form with the product’s current values, and remembers what the person was shown, with the product in the session', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1', 'p1');
    expect(reply).toMatchObject({ body: expect.stringContaining('Premium Basmati Rice 5kg'), flow: { flowKey: 'edit_product', flowId: '555', token: 'tok-e', cta: 'Edit product', screen: 'EDIT_PRODUCT', mode: 'published' } });
    const data = reply!.flow!.data as Record<string, unknown>;
    expect(data).toMatchObject({ heading: 'Editing Premium Basmati Rice 5kg (RICE0012)', init_name: 'Premium Basmati Rice 5kg', init_category: 'Rice & Grains', init_brand: 'India Gate', init_selling: '450', init_purchase: '380', init_gst: '5', init_hsn: '10063010', init_status: 'active' });
    expect(h.sessions.open).toHaveBeenCalledWith({
      link, conversationId: 'conv1', flowKey: 'edit_product',
      context: expect.objectContaining({ productId: 'p1', categories: ['Rice & Grains', 'General'], before: { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', sellingPrice: 450, purchasePrice: 380, gstRate: 5, hsnCode: '10063010', active: true } }),
    });
  });

  it('declares exactly the keys the Flow JSON’s screen declares: the two cannot drift apart', async () => {
    const reply = await build().service.open(link, user, 'conv1', 'p1');
    expect(Object.keys(reply!.flow!.data).sort()).toEqual(Object.keys(EDIT_PRODUCT_FLOW_JSON.screens[0]!.data).sort());
  });

  it('the product’s own category is a choice even when the list no longer has it', async () => {
    const h = build({ product: product({ category: 'Old Category' }) });
    const reply = await h.service.open(link, user, 'conv1', 'p1');
    expect((reply!.flow!.data as { categories: Array<{ id: string }> }).categories.map((c) => c.id)).toEqual(['Old Category', 'General', 'Rice & Grains']);
    expect((reply!.flow!.data as { init_category: string }).init_category).toBe('Old Category');
  });

  it('a product with no brand, HSN or GST rate starts those empty', async () => {
    const h = build({ product: product({ brand: null, hsnCode: null, gstRate: null }) });
    const data = (await h.service.open(link, user, 'conv1', 'p1'))!.flow!.data as Record<string, unknown>;
    expect(data).toMatchObject({ init_brand: '', init_hsn: '', init_gst: '' });
    expect((h.sessions.open.mock.calls[0][0].context as { before: { gstRate: unknown } }).before.gstRate).toBeNull();
  });

  it('a GST rate the form does not offer starts empty (kept as it is unless one is chosen)', async () => {
    const data = (await build({ product: product({ gstRate: '13.00' }) }).service.open(link, user, 'conv1', 'p1'))!.flow!.data as { init_gst: string };
    expect(data.init_gst).toBe('');
  });

  it('shows an inactive product as inactive', async () => {
    const data = (await build({ product: product({ isActive: false }) }).service.open(link, user, 'conv1', 'p1'))!.flow!.data as { init_status: string };
    expect(data.init_status).toBe('inactive');
  });

  it('keeps to Meta’s limits: a long name makes a heading of 80 characters at most, titles 30, 200 options', async () => {
    const long = 'A product with a really very long name indeed, long enough to overflow the heading';
    const many = Array.from({ length: 300 }, (_, i) => ({ name: `Category number ${i} with a very long name` }));
    const reply = await build({ product: product({ description: long }), categories: many }).service.open(link, user, 'conv1', 'p1');
    const data = reply!.flow!.data as { heading: string; categories: Array<{ title: string }> };
    expect(data.heading.length).toBeLessThanOrEqual(FLOW_LIMITS.heading);
    expect(data.categories).toHaveLength(FLOW_LIMITS.options);
    for (const c of data.categories) expect(c.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
  });

  it('starting values the person gave (after a problem) win over the product’s, but the session still remembers what they were first shown', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1', 'p1', { sellingPrice: 470, name: 'New name', category: 'general', active: false });
    expect(reply!.flow!.data).toMatchObject({ init_selling: '470', init_name: 'New name', init_category: 'General', init_status: 'inactive', init_purchase: '380' });
    expect((h.sessions.open.mock.calls[0][0].context as { before: { sellingPrice: number } }).before.sellingPrice).toBe(450);
  });

  it('can open the unpublished version for testing', async () => {
    expect((await build({ mode: 'draft' }).service.open(link, user, 'conv1', 'p1'))!.flow!.mode).toBe('draft');
  });
});
