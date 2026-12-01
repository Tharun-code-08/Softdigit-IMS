import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { CatalogBulkWriteToolsService, MAX_IMPORT_ROWS, skuPrefix } from './catalog-bulk-write-tools.service';

const SHOP = '0f0e0d0c-0b0a-4908-8706-050403020100';

const user = {
  id: 'u1',
  shopId: SHOP,
  companyId: 'c1',
  tenantShopIds: [SHOP],
  permissions: ['product:write'],
} as unknown as RequestUser;
const ctx: AgentToolContext = { user, companyId: 'c1', conversationId: 'conv-1', linkId: 'link-1' };
const oil = { id: 'p1', productCode: 'GRC001', description: 'Coconut Oil 1L', category: 'Grocery' };

function harness() {
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn() };
  const tasks = {
    createDraft: jest.fn(async (input: Record<string, unknown>) => ({ id: 'task-1', taskNumber: 41, status: 'WAITING_APPROVAL', summary: input.summary })),
  };
  const products = {
    get: jest.fn().mockResolvedValue(oil),
    list: jest.fn().mockResolvedValue({ data: [] }),
    create: jest.fn().mockResolvedValue({ id: 'new' }),
    remove: jest.fn().mockResolvedValue({ ok: true, archived: true }),
    deletionImpact: jest.fn().mockResolvedValue({ action: 'archive', archived: false, currentStock: 12 }),
  };
  const service = new CatalogBulkWriteToolsService(registry, executor as never, tasks as never, products as never);
  service.onModuleInit();
  const runners = Object.fromEntries(executor.registerRunner.mock.calls.map((call) => [call[0].name, call[0]]));
  return {
    archive: registry.get('catalog.archive_product')!,
    importer: registry.get('catalog.import_products')!,
    runners,
    tasks,
    products,
  };
}

describe('CatalogBulkWriteToolsService — archive_product', () => {
  it('is a confirmation tool gated by product:write', () => {
    const { archive } = harness();
    expect(archive.name).toBe('archive_product');
    expect(archive.confirmationRequired).toBe(true);
    expect(archive.requiredPermission).toBe('product:write');
  });

  it('drafts archiving a used product and says stock will be written off', async () => {
    const h = harness();
    const result = (await h.archive.handler(ctx, { product_id: 'p1' })) as { summary: string };
    expect(result.summary).toContain('Coconut Oil 1L (GRC001)');
    expect(result.summary).toContain('archived');
    expect(result.summary).toContain('12 left in stock will be written off');
    expect(h.products.remove).not.toHaveBeenCalled();
  });

  it('drafts deleting an unused product, and stops when it is already archived', async () => {
    const h = harness();
    h.products.deletionImpact.mockResolvedValue({ action: 'delete', archived: false, currentStock: 0 });
    expect(((await h.archive.handler(ctx, { product_id: 'p1' })) as { summary: string }).summary).toContain('deleted for good');
    h.products.deletionImpact.mockResolvedValue({ action: 'archive', archived: true });
    expect(await h.archive.handler(ctx, { product_id: 'p1' })).toHaveProperty('clarify');
  });

  it('on approval removes the product, and treats an earlier removal as done', async () => {
    const h = harness();
    const runner = h.runners['catalog.archive_product'];
    const payload = { productId: 'p1', productLabel: 'Coconut Oil 1L (GRC001)', action: 'archive' };
    const result = await runner.run(user, payload);
    expect(h.products.remove).toHaveBeenCalledWith(user, 'p1');
    expect(runner.describe(result)).toContain('archived');
    h.products.remove.mockRejectedValue(new Error('This product has already been deleted (archived).'));
    expect(await runner.run(user, payload)).toMatchObject({ archived: true });
  });
});

describe('CatalogBulkWriteToolsService — import_products', () => {
  const rows = [
    { product_code: 'gro900', name: 'Basmati Rice 5kg', category: 'Grocery', purchase_price: 400, selling_price: 520, gst_rate: 5 },
    { name: 'Toor Dal 1kg', category: 'Grocery', purchase_price: 110, selling_price: 140 },
    { name: '', category: 'Grocery', purchase_price: 1, selling_price: 2 },
    { product_code: 'GRC001', name: 'Coconut Oil 1L', category: 'Grocery', purchase_price: 1, selling_price: 2 },
  ];

  it('is a confirmation tool gated by product:write', () => {
    const { importer } = harness();
    expect(importer.confirmationRequired).toBe(true);
    expect(importer.requiredPermission).toBe('product:write');
  });

  it('drafts valid rows, generates missing codes, and reports bad rows and existing codes', async () => {
    const h = harness();
    h.products.list.mockImplementation(async (_user: unknown, query: { search: string }) =>
      query.search === 'GRC001' ? { data: [oil] } : query.search === 'GRO' ? { data: [{ productCode: 'GRO007' }] } : { data: [] },
    );
    const result = (await h.importer.handler(ctx, { rows })) as {
      summary: string;
      drafted: number;
      invalid_rows: Array<{ row: number }>;
      existing_codes: string[];
    };
    expect(result.drafted).toBe(2);
    expect(result.invalid_rows.map((r) => r.row)).toEqual([3]);
    expect(result.existing_codes).toEqual(['GRC001']);
    expect(result.summary).toContain('GRO900: Basmati Rice 5kg');
    expect(result.summary).toContain('GRO008: Toor Dal 1kg');
    expect(h.products.create).not.toHaveBeenCalled();
    const payload = h.tasks.createDraft.mock.calls[0][0].payload as { rows: Array<Record<string, unknown>> };
    expect(payload.rows[0]).toMatchObject({ productCode: 'GRO900', gstRate: 5, plants: [{ shopId: SHOP, openingStock: 0 }] });
  });

  it('refuses too many rows and drafts nothing when every row is bad', async () => {
    const h = harness();
    const many = Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => rows[0]);
    await expect(h.importer.handler(ctx, { rows: many })).rejects.toThrow(/at most/);
    expect(await h.importer.handler(ctx, { rows: [rows[2]] })).toHaveProperty('clarify');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('on approval creates each product and counts earlier-made and failed ones', async () => {
    const h = harness();
    const runner = h.runners['catalog.import_products'];
    const row = (code: string, name: string) => ({ productCode: code, description: name, category: 'Grocery', uom: 'NOS', purchasePrice: 10, sellingPrice: 12, plants: [{ shopId: SHOP, openingStock: 0 }] });
    h.products.create
      .mockResolvedValueOnce({ id: 'a' })
      .mockRejectedValueOnce(new Error('Product code already exists'))
      .mockRejectedValueOnce(new Error('boom'));
    h.products.list.mockImplementation(async (_user: unknown, query: { search: string }) =>
      query.search === 'GRO002' ? { data: [{ id: 'b', productCode: 'GRO002', description: 'Dal' }] } : { data: [] },
    );
    const result = await runner.run(user, { rows: [row('GRO001', 'Rice'), row('GRO002', 'Dal'), row('GRO003', 'Salt')] });
    expect(result).toEqual({ created: ['GRO001', 'GRO002'], alreadyThere: [], failed: [{ code: 'GRO003', error: 'boom' }] });
    expect(() => runner.verify(result)).not.toThrow();
    expect(runner.describe(result)).toContain('2 product(s) created');
    expect(runner.describe(result)).toContain('GRO003: boom');
    expect(() => runner.verify({ created: [], alreadyThere: [], failed: [{ code: 'X', error: 'nope' }] })).toThrow();
  });

  it('uses the same code prefix as the products service', () => {
    expect(skuPrefix('Grocery')).toBe('GRO');
    expect(skuPrefix('TV')).toBe('TVX');
    expect(skuPrefix('!!')).toBe('PRD');
  });
});
