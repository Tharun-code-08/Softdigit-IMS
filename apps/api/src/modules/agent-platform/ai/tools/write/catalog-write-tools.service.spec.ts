import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { CatalogWriteToolsService } from './catalog-write-tools.service';
import { finderOver } from '../finders.testing';

const user = {
  id: 'u1',
  shopId: '11111111-1111-4111-8111-111111111111',
  companyId: 'c1',
  tenantShopIds: ['11111111-1111-4111-8111-111111111111'],
  permissions: ['product:write'],
} as unknown as RequestUser;

const ctx: AgentToolContext = { user, companyId: 'c1', conversationId: 'conv-1', linkId: 'link-1' };

const panel = {
  id: 'p9',
  productCode: 'ELEC0501',
  description: 'LED Panel 20W',
  uom: 'NOS',
  purchasePrice: 300,
  sellingPrice: 450,
};

function buildHarness() {
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn() };
  const tasks = {
    updateDraft: jest.fn().mockResolvedValue(true),
    createDraft: jest.fn(async (input: Record<string, unknown>) => ({
      id: 'task-1',
      taskNumber: 901,
      status: 'WAITING_APPROVAL',
      summary: input.summary,
    })),
  };
  const products = {
    get: jest.fn().mockResolvedValue(panel),
    list: jest.fn().mockResolvedValue({ data: [] }),
    create: jest.fn().mockResolvedValue(panel),
    update: jest.fn().mockResolvedValue({ ...panel, sellingPrice: 899 }),
    remove: jest.fn().mockResolvedValue({ ok: true }),
    deletionImpact: jest.fn().mockResolvedValue({ canDelete: false, currentStock: 12 }),
  };

  const prisma = {
    shop: { findMany: jest.fn().mockResolvedValue([{ id: '11111111-1111-4111-8111-111111111111', shopName: 'Main warehouse', shopNumber: 'HQ-001' }]) },
    storageLocation: { findMany: jest.fn().mockResolvedValue([] as Array<{ id: string; code: string; name: string | null }>) },
  };
  const service = new CatalogWriteToolsService(registry, executor as never, tasks as never, products as never, prisma as never, finderOver(products));
  service.onModuleInit();
  const createTool = registry.get('catalog.create_product')!;
  const updateTool = registry.get('catalog.update_product')!;
  const runners = Object.fromEntries(
    executor.registerRunner.mock.calls.map((call) => [call[0].name, call[0]]),
  );
  return { service, registry, executor, tasks, products, prisma, createTool, updateTool, runners };
}

describe('CatalogWriteToolsService.draftCreateProduct — from the WhatsApp form', () => {
  const form = {
    description: 'Premium Basmati Rice 5kg',
    category: 'Rice & Grains',
    uom: 'PKT',
    selling_price: 450,
    purchase_price: 380,
    gst_rate: 5,
    brand: 'India Gate',
    hsn_code: '10063010',
    shop_id: '11111111-1111-4111-8111-111111111111',
    storage_location_id: '22222222-2222-4222-8222-222222222222',
    opening_stock: 24,
    warehouse_label: 'Main warehouse',
    storage_location_label: 'Rack A',
  };

  it('carries the storage location and opening stock into the draft, and says them in the summary', async () => {
    const h = buildHarness();
    const result = (await h.service.draftCreateProduct(ctx, form)) as { task_number: number; summary: string };
    const payload = h.tasks.createDraft.mock.calls[0][0].payload as Record<string, unknown>;
    expect(payload).toMatchObject({ description: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', uom: 'PKT', purchasePrice: 380, sellingPrice: 450, gstRate: 5, brand: 'India Gate', hsnCode: '10063010' });
    expect(payload.plants).toEqual([{ shopId: '11111111-1111-4111-8111-111111111111', storageLocationId: '22222222-2222-4222-8222-222222222222', openingStock: 24 }]);
    expect(result.summary).toContain('Warehouse: Main warehouse');
    expect(result.summary).toContain('Storage location: Rack A');
    expect(result.summary).toContain('Opening stock: 24 PKT');
    expect(result.summary).toContain('Brand: India Gate');
    expect(result.summary).toContain('HSN: 10063010');
    expect(result.summary).not.toContain('zero stock');
    // The label is for the summary only: it is never part of what is saved.
    expect(JSON.stringify(payload)).not.toContain('Rack A');
    expect(h.products.create).not.toHaveBeenCalled();
  });

  it('with no opening stock it still says it starts empty, and keeps the location', async () => {
    const h = buildHarness();
    const result = (await h.service.draftCreateProduct(ctx, { ...form, opening_stock: 0 })) as { summary: string };
    expect((h.tasks.createDraft.mock.calls[0][0].payload as { plants: unknown }).plants).toEqual([{ shopId: '11111111-1111-4111-8111-111111111111', storageLocationId: '22222222-2222-4222-8222-222222222222', openingStock: 0 }]);
    expect(result.summary).toContain('Starts with zero stock');
  });

  it('a draft made as before (no form fields) is unchanged', async () => {
    const h = buildHarness();
    await h.service.draftCreateProduct(ctx, { description: 'Pen', selling_price: 10 });
    expect((h.tasks.createDraft.mock.calls[0][0].payload as { plants: unknown }).plants).toEqual([{ shopId: '11111111-1111-4111-8111-111111111111', openingStock: 0 }]);
  });

  it('refuses an opening stock that is negative or not a number', async () => {
    const h = buildHarness();
    await expect(h.service.draftCreateProduct(ctx, { ...form, opening_stock: -1 })).rejects.toThrow(/opening_stock must be/);
    await expect(h.service.draftCreateProduct(ctx, { ...form, opening_stock: 'lots' })).rejects.toThrow(/opening_stock must be/);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });
});

describe('CatalogWriteToolsService registrations', () => {
  it('binds every product task to the products module', () => {
    const h = buildHarness();
    for (const id of ['catalog.create_product', 'catalog.update_product', 'catalog.remove_product']) {
      expect(h.registry.get(id)?.requiredModule).toBe('products');
    }
  });
});

describe('CatalogWriteToolsService — create_product', () => {
  it('drafts a task with code, prices and zero opening stock', async () => {
    const h = buildHarness();
    const result = (await h.createTool.handler(ctx, {
      product_code: 'elec0501',
      description: 'LED Panel 20W',
      category: 'Electrical',
      purchase_price: 300,
      selling_price: 450,
    })) as { task_number: number; summary: string };
    expect(result.task_number).toBe(901);
    expect(result.summary).toContain('ELEC0501');
    expect(h.products.create).not.toHaveBeenCalled();
    const payload = h.tasks.createDraft.mock.calls[0][0].payload as Record<string, unknown>;
    expect(payload.plants).toEqual([{ shopId: '11111111-1111-4111-8111-111111111111', openingStock: 0 }]);
  });

  it('drafts from a name and a selling price alone; the code is given on approval', async () => {
    const h = buildHarness();
    const result = (await h.createTool.handler(ctx, { description: 'LED Panel 20W', selling_price: 450 })) as { summary: string };
    expect(result.summary).toContain('Code: given when you approve');
    expect(result.summary).toContain('same as selling');
    const payload = h.tasks.createDraft.mock.calls[0][0].payload as Record<string, unknown>;
    expect(payload).toMatchObject({ category: 'General', purchasePrice: 450, sellingPrice: 450 });
    expect(payload.productCode).toBeUndefined();

    await h.runners['catalog.create_product'].run(user, { ...payload, plants: [{ shopId: '0f8fad5b-d9cb-469f-a165-70867728950e', openingStock: 0 }] });
    expect(h.products.create).toHaveBeenCalledWith(user, expect.objectContaining({ description: 'LED Panel 20W' }), { generateCode: true });
  });

  it('clarifies instead of drafting when the code already exists', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [panel] });
    const result = (await h.createTool.handler(ctx, {
      product_code: 'ELEC0501',
      description: 'x',
      category: 'y',
      purchase_price: 1,
      selling_price: 2,
    })) as { clarify?: string };
    expect(result.clarify).toContain('already exists');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('runner resolves the existing product when a retry hits the unique code', async () => {
    const h = buildHarness();
    h.products.create.mockRejectedValue(new Error('unique constraint'));
    h.products.list.mockResolvedValue({ data: [panel] });
    const result = await h.runners['catalog.create_product'].run(user, {
      productCode: 'ELEC0501',
      description: 'LED Panel 20W',
      category: 'Electrical',
      uom: 'NOS',
      purchasePrice: 300,
      sellingPrice: 450,
      plants: [{ shopId: '0f8fad5b-d9cb-469f-a165-70867728950e', openingStock: 0 }],
    });
    expect((result as { id: string }).id).toBe('p9');
  });

  it('runner rejects an existing product whose approved payload differs', async () => {
    const h = buildHarness();
    h.products.create.mockRejectedValue(new Error('unique constraint'));
    h.products.list.mockResolvedValue({ data: [panel] });
    await expect(h.runners['catalog.create_product'].run(user, {
      productCode: 'ELEC0501',
      description: 'LED bulb 9W',
      category: 'Electrical',
      uom: 'NOS',
      purchasePrice: 300,
      sellingPrice: 450,
      plants: [{ shopId: '0f8fad5b-d9cb-469f-a165-70867728950e', openingStock: 0 }],
    })).rejects.toThrow(/does not match/);
    expect(h.products.create).toHaveBeenCalledTimes(1);
  });
});

describe('CatalogWriteToolsService — update_product', () => {
  it('drafts a price change showing old → new', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [panel] });
    const result = (await h.updateTool.handler(ctx, {
      product_query: 'ELEC0501',
      selling_price: 899,
    })) as { summary: string };
    expect(result.summary).toContain('450');
    expect(result.summary).toContain('899');
    expect(h.products.update).not.toHaveBeenCalled();
    const payload = h.tasks.createDraft.mock.calls[0][0].payload as { changes: Record<string, unknown> };
    expect(payload.changes).toEqual({ sellingPrice: 899 });
  });

  it('writes switching a product off as its own line, which the phone app reads', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [panel] });
    const result = (await h.updateTool.handler(ctx, { product_query: 'ELEC0501', is_active: false })) as { summary: string };
    expect(result.summary.split('\n')).toContain('- Deactivate the product');
    expect(h.tasks.createDraft.mock.calls[0][0].payload).toMatchObject({ changes: { isActive: false } });
  });

  it('rejects an update with no fields', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [panel] });
    await expect(h.updateTool.handler(ctx, { product_query: 'ELEC0501' })).rejects.toThrow(/No changes/);
  });

  it('runner rejects a draft the REST DTO would reject', async () => {
    const h = buildHarness();
    await expect(
      h.runners['catalog.create_product'].run(user, { productCode: 'X' }, {} as never, {} as never),
    ).rejects.toThrow(/Invalid draft/);
    expect(h.products.create).not.toHaveBeenCalled();
  });

  it('runner applies the change through ProductsService.update', async () => {
    const h = buildHarness();
    await h.runners['catalog.update_product'].run(user, {
      productId: 'p9',
      changes: { sellingPrice: 899 },
    });
    expect(h.products.update).toHaveBeenCalledWith(user, 'p9', { sellingPrice: 899 });
  });
});

describe('CatalogWriteToolsService — remove_product', () => {
  const removeTool = (h: ReturnType<typeof buildHarness>) => h.registry.get('catalog.remove_product')!;
  const blocked = () =>
    new BadRequestException({ message: 'Cannot delete', error: { message: 'Cannot delete', code: 'PRODUCT_DELETE_BLOCKED' } });

  it('is a confirmation tool gated by product:write', () => {
    const tool = removeTool(buildHarness());
    expect(tool.name).toBe('remove_product');
    expect(tool.confirmationRequired).toBe(true);
    expect(tool.requiredPermission).toBe('product:write');
  });

  it('drafts deactivating a product with stock or history, without changing anything', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [panel] });
    const result = (await removeTool(h).handler(ctx, { product_id: 'p9' })) as { summary: string };
    expect(result.summary).toContain('LED Panel 20W (ELEC0501)');
    expect(result.summary).toContain('deactivated instead of deleted');
    expect(result.summary).toContain('The 12 in stock stay on the books');
    expect(h.tasks.createDraft).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'catalog.remove_product', payload: expect.objectContaining({ action: 'deactivate' }) }),
    );
    expect(h.products.remove).not.toHaveBeenCalled();
    expect(h.products.update).not.toHaveBeenCalled();
  });

  it('drafts deleting a product that was never used, and stops when it is already deactivated', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [panel] });
    h.products.deletionImpact.mockResolvedValue({ canDelete: true, currentStock: 0 });
    expect(((await removeTool(h).handler(ctx, { product_id: 'p9' })) as { summary: string }).summary).toContain('deleted for good');
    h.products.deletionImpact.mockResolvedValue({ canDelete: false, currentStock: 0 });
    h.products.get.mockResolvedValue({ ...panel, isActive: false });
    expect(await removeTool(h).handler(ctx, { product_id: 'p9' })).toHaveProperty('clarify');
  });

  it('on approval deletes an unused product, and treats an earlier deletion as done', async () => {
    const h = buildHarness();
    const runner = h.runners['catalog.remove_product'];
    const payload = { productId: 'p9', productLabel: 'LED Panel 20W (ELEC0501)', action: 'delete' };
    const result = await runner.run(user, payload);
    expect(h.products.remove).toHaveBeenCalledWith(user, 'p9');
    expect(runner.describe(result)).toBe('✅ *LED Panel 20W (ELEC0501)* was deleted.');

    h.products.remove.mockRejectedValue(new NotFoundException('Product not found'));
    h.products.get.mockRejectedValue(new NotFoundException('Product not found'));
    expect(await runner.run(user, payload)).toMatchObject({ outcome: 'deleted' });
    expect(h.products.update).not.toHaveBeenCalled();
  });

  it('deactivates instead when the product was used after the draft, or when that was the plan', async () => {
    const h = buildHarness();
    const runner = h.runners['catalog.remove_product'];
    h.products.remove.mockRejectedValue(blocked());
    const result = await runner.run(user, { productId: 'p9', productLabel: 'LED Panel 20W (ELEC0501)', action: 'delete' });
    expect(h.products.update).toHaveBeenCalledWith(user, 'p9', expect.objectContaining({ isActive: false }));
    expect(runner.describe(result)).toContain('was deactivated');

    h.products.remove.mockClear();
    await runner.run(user, { productId: 'p9', productLabel: 'LED Panel 20W (ELEC0501)', action: 'deactivate' });
    expect(h.products.remove).not.toHaveBeenCalled();
    expect(h.products.update).toHaveBeenCalledTimes(2);
  });

  it('does not hide a product when deleting failed for another reason', async () => {
    const h = buildHarness();
    h.products.remove.mockRejectedValue(new Error('Database is down'));
    await expect(
      h.runners['catalog.remove_product'].run(user, { productId: 'p9', productLabel: 'LED Panel 20W (ELEC0501)', action: 'delete' }),
    ).rejects.toThrow('Database is down');
    expect(h.products.update).not.toHaveBeenCalled();
  });

  it('does not treat deletion verification database failures as proof of deletion', async () => {
    const h = buildHarness();
    h.products.remove.mockRejectedValue(new Error('Delete failed'));
    h.products.get.mockRejectedValue(new Error('Verification database is down'));
    await expect(
      h.runners['catalog.remove_product'].run(user, { productId: 'p9', productLabel: 'LED Panel 20W (ELEC0501)', action: 'delete' }),
    ).rejects.toThrow('Verification database is down');
    expect(h.products.update).not.toHaveBeenCalled();
  });
});

describe('CatalogWriteToolsService — warehouse and storage location from chat', () => {
  // The web app's chat has nothing to tap under a draft, so the model asks.
  const inApp = { user, companyId: 'c1', conversationId: 'conv-1' };
  const shop = '11111111-1111-4111-8111-111111111111';
  const rack = { id: '22222222-2222-4222-8222-222222222222', code: 'RACK', name: 'Rack A' };
  const back = { id: '33333333-3333-4333-8333-333333333333', code: 'BACK', name: null };
  const plants = (h: ReturnType<typeof buildHarness>) => (h.tasks.createDraft.mock.calls[0][0].payload as { plants: unknown }).plants;

  it('takes the warehouse by name and uses its only location', async () => {
    const h = buildHarness();
    h.prisma.storageLocation.findMany.mockResolvedValue([rack]);
    const result = (await h.createTool.handler(inApp, { description: 'Rice', selling_price: 10, shop_id: 'main warehouse' })) as { summary: string };
    expect(plants(h)).toEqual([{ shopId: shop, storageLocationId: rack.id, openingStock: 0 }]);
    expect(result.summary).toContain('Warehouse: Main warehouse');
    expect(result.summary).toContain('Storage location: Rack A');
  });

  it('asks which location when there are several, and takes the one named', async () => {
    const h = buildHarness();
    h.prisma.storageLocation.findMany.mockResolvedValue([back, rack]);
    await expect(h.createTool.handler(inApp, { description: 'Rice', selling_price: 10 })).resolves.toEqual({ clarify: expect.stringContaining('BACK, Rack A') });
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
    await h.createTool.handler(inApp, { description: 'Rice', selling_price: 10, storage_location: 'back' });
    expect(plants(h)).toEqual([{ shopId: shop, storageLocationId: back.id, openingStock: 0 }]);
  });

  it('asks about a warehouse that is not one of theirs, and drafts nothing', async () => {
    const h = buildHarness();
    await expect(h.createTool.handler(inApp, { description: 'Rice', selling_price: 10, shop_id: 'Godown 9' })).resolves.toEqual({ clarify: expect.stringContaining('Main warehouse') });
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('never takes a missing selling price as zero', async () => {
    const h = buildHarness();
    await expect(h.createTool.handler(inApp, { description: 'Rice', selling_price: null })).rejects.toThrow(/selling_price/);
  });
});

describe('CatalogWriteToolsService — a product filled in by tapping (WhatsApp)', () => {
  const rack = { id: '22222222-2222-4222-8222-222222222222', code: 'RACK', name: 'Rack A' };
  const back = { id: '33333333-3333-4333-8333-333333333333', code: 'BACK', name: null };
  const onWhatsApp = { ...ctx, linkId: 'link-1' };
  type Stored = { version: number; sellingPrice: number | null; purchasePrice: number; asks: Array<{ chosen: unknown }>; plants: unknown };

  it('drafts without a location or price, blocks approval, and unblocks as each is given', async () => {
    const h = buildHarness();
    h.prisma.storageLocation.findMany.mockResolvedValue([back, rack]);
    await h.createTool.handler(onWhatsApp, { description: 'Rice' });
    const draft = h.tasks.createDraft.mock.calls[0][0];
    let payload = draft.payload as Stored;
    const blockers = () => h.runners['catalog.create_product'].blockers(payload);
    expect(blockers()).toHaveLength(2);
    expect(draft.summary).toContain('Selling price: (not given)');
    expect(draft.summary).not.toContain('Reply *approve*');

    await h.service.fillProductDraft(user, { id: 't1', payload }, 'location', rack.id);
    payload = h.tasks.updateDraft.mock.calls[0][2] as Stored;
    await h.service.fillProductDraft(user, { id: 't1', payload }, 'price', 45);
    payload = h.tasks.updateDraft.mock.calls[1][2] as Stored;
    expect(blockers()).toEqual([]);
    expect(payload).toMatchObject({ sellingPrice: 45, purchasePrice: 45, plants: [{ storageLocationId: rack.id }] });
    expect(h.tasks.updateDraft.mock.calls[1][3]).toContain('Storage location: Rack A');
  });

  it('refuses a choice that was not offered', async () => {
    const h = buildHarness();
    h.prisma.storageLocation.findMany.mockResolvedValue([back, rack]);
    await h.createTool.handler(onWhatsApp, { description: 'Rice', selling_price: 10 });
    await expect(h.service.fillProductDraft(user, { id: 't1', payload: h.tasks.createDraft.mock.calls[0][0].payload }, 'location', 'other')).rejects.toThrow(/not on this draft/);
    expect(h.tasks.updateDraft).not.toHaveBeenCalled();
  });
});

describe('CatalogWriteToolsService: the phone app\u2019s fingerprint', () => {
  it('asks for it to remove a product or switch one off, not for another change', () => {
    const h = buildHarness();
    const update = h.registry.get('catalog.update_product')!;
    const mark = update.phoneConfirm as (payload: unknown) => boolean;
    expect(mark({ productId: 'p1', changes: { isActive: false } })).toBe(true);
    expect(mark({ productId: 'p1', changes: { isActive: true } })).toBe(false);
    expect(mark({ productId: 'p1', changes: { sellingPrice: 90 } })).toBe(false);
    expect(h.registry.get('catalog.remove_product')!.phoneConfirm).toBe(true);
    expect(h.registry.get('catalog.create_product')!.phoneConfirm).toBeUndefined();
  });
});
