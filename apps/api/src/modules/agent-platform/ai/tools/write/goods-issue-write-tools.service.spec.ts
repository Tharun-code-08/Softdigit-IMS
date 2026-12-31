import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { GoodsIssueWriteToolsService } from './goods-issue-write-tools.service';
import { finderOver } from '../finders.testing';

const user = {
  id: 'u1',
  shopId: 'shop-1',
  companyId: 'c1',
  tenantShopIds: ['shop-1'],
  permissions: ['goods_issue:create'],
} as unknown as RequestUser;
const ctx: AgentToolContext = { user, companyId: 'c1', conversationId: 'conv-1', linkId: 'link-1' };
const bolt = { id: 'p1', productCode: 'BOLT-8', description: 'Bolt M8', uom: 'PCS' };

function harness() {
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn() };
  const tasks = {
    createDraft: jest.fn(async (input: Record<string, unknown>) => ({ id: 'task-1', taskNumber: 31, status: 'WAITING_APPROVAL', summary: input.summary })),
  };
  const products = {
    get: jest.fn().mockResolvedValue(bolt),
    list: jest.fn().mockResolvedValue({ data: [bolt] }),
    stockByProduct: jest.fn().mockResolvedValue(new Map([['p1', 100]])),
  };
  const shops = { list: jest.fn().mockResolvedValue({ data: [{ id: 'shop-1', shopName: 'Main Store' }] }) };
  const goodsIssues = {
    create: jest.fn().mockResolvedValue({ id: 'gi-1', giNumber: 'GI-0001', status: 'DRAFT' }),
    post: jest.fn().mockResolvedValue({ id: 'gi-1', giNumber: 'GI-0001', status: 'POSTED' }),
  };
  // The units each product is kept in, as the database would say.
  const prisma = {
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
    product: { findMany: jest.fn(async () => [{ id: 'p1', uom: 'PCS', units: [] }]) },
    uom: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
  };
  const service = new GoodsIssueWriteToolsService(registry, executor as never, tasks as never, products as never, shops as never, goodsIssues as never, prisma as never, finderOver(products), { draftOpen: jest.fn().mockResolvedValue({ task_number: 1, summary: 'open lines' }) } as never);
  service.onModuleInit();
  const tool = registry.get('inventory.create_goods_issue')!;
  const runner = executor.registerRunner.mock.calls[0][0];
  return { tool, runner, tasks, products, goodsIssues, prisma };
}

describe('GoodsIssueWriteToolsService — create_goods_issue', () => {
  it('is a confirmation tool gated by goods_issue:create', () => {
    const { tool } = harness();
    expect(tool.name).toBe('create_goods_issue');
    expect(tool.confirmationRequired).toBe(true);
    expect(tool.requiredPermission).toBe('goods_issue:create');
    expect(tool.requiredModule).toBe('goods-issues');
  });

  it('drafts a goods issue that warns stock will go down, without touching stock', async () => {
    const h = harness();
    const result = (await h.tool.handler(ctx, { issue_type: 'Production', items: [{ product_query: 'Bolt M8', quantity: 5 }] })) as { summary: string; task_number: number };
    expect(result.task_number).toBe(31);
    expect(result.summary).toContain('Bolt M8 (BOLT-8): 5 PCS');
    expect(result.summary).toContain('Main Store');
    expect(result.summary).toContain('stock goes down');
    expect(h.goodsIssues.create).not.toHaveBeenCalled();
    const payload = h.tasks.createDraft.mock.calls[0][0].payload as Record<string, unknown>;
    expect(payload).toMatchObject({ shopId: 'shop-1', issueType: 'Production', items: [{ productId: 'p1', quantity: 5, uom: 'PCS' }] });
  });

  it('flags a line that asks for more than the store holds', async () => {
    const h = harness();
    h.products.stockByProduct.mockResolvedValue(new Map([['p1', 2]]));
    const result = (await h.tool.handler(ctx, { issue_type: 'Maintenance', items: [{ product_id: 'p1', quantity: 5 }] })) as { summary: string };
    expect(result.summary).toContain('only 2 in stock');
  });

  it('400 g from 2 kg on the Guest house template: shows 400 g = 0.4 KG and 1.6 KG left, and drafts 0.4 KG', async () => {
    const h = harness();
    h.prisma.companySetting.findUnique.mockResolvedValue({ value: 'guest-house' });
    const rice = { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG' };
    h.products.list.mockResolvedValue({ data: [rice] });
    h.prisma.product.findMany.mockResolvedValue([{ id: 'p1', uom: 'KG', units: [] }]);
    h.products.stockByProduct.mockResolvedValue(new Map([['p1', 2]]));
    const result = (await h.tool.handler(ctx, { issue_type: 'Production', items: [{ product_id: 'p1', quantity: 400, unit: 'g' }] })) as { summary: string };
    expect(result.summary).toContain('Rice (RICE): 400 g = 0.4 KG (1.6 KG left)');
    expect(h.tasks.createDraft.mock.calls[0][0].payload).toMatchObject({ items: [{ productId: 'p1', quantity: 0.4, uom: 'KG' }] });
    expect(result.summary).not.toContain('only');
  });

  it('refuses a unit the product cannot be issued in instead of guessing (litres of a kg product, and g of a kg product outside Guest house)', async () => {
    const h = harness();
    h.prisma.product.findMany.mockResolvedValue([{ id: 'p1', uom: 'KG', units: [] }]);
    await expect(h.tool.handler(ctx, { issue_type: 'Production', items: [{ product_id: 'p1', quantity: 400, unit: 'g' }] })).rejects.toThrow(/kept in KG, not G/);
    h.prisma.companySetting.findUnique.mockResolvedValue({ value: 'guest-house' });
    await expect(h.tool.handler(ctx, { issue_type: 'Production', items: [{ product_id: 'p1', quantity: 1, unit: 'L' }] })).rejects.toThrow(/kept in KG, not L/);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('refuses "2 bag" of a product kept in kg instead of taking 2 kg', async () => {
    const h = harness();
    h.prisma.product.findMany.mockResolvedValue([{ id: 'p1', uom: 'KG', units: [] }]);
    await expect(h.tool.handler(ctx, { issue_type: 'Production', items: [{ product_id: 'p1', quantity: 2, unit: 'bag' }] })).rejects.toThrow(/kept in KG, not BAG/);
  });

  it('fills the reason of a Usage issue itself (what and when), as the web does, and keeps one that was given', async () => {
    const h = harness();
    await h.tool.handler(ctx, { issue_type: 'Usage', items: [{ product_id: 'p1', quantity: 5 }] });
    expect(h.tasks.createDraft.mock.calls.at(-1)![0].payload).toMatchObject({ issueType: 'Usage', otherReason: expect.stringMatching(/^Usage of the stock on \d{2}\/\d{2}\/\d{4} and \d{2}:\d{2} (AM|PM)$/) });
    await h.tool.handler(ctx, { issue_type: 'Usage', other_reason: 'Kitchen, lunch', items: [{ product_id: 'p1', quantity: 5 }] });
    expect(h.tasks.createDraft.mock.calls.at(-1)![0].payload).toMatchObject({ issueType: 'Usage', otherReason: 'Kitchen, lunch' });
  });

  it('validates the issue type, the Others reason and quantities', async () => {
    const h = harness();
    await expect(h.tool.handler(ctx, { issue_type: 'Gift', items: [{ product_id: 'p1', quantity: 1 }] })).rejects.toThrow(/issue_type/);
    expect(await h.tool.handler(ctx, { issue_type: 'Others', items: [{ product_id: 'p1', quantity: 1 }] })).toHaveProperty('clarify');
    await expect(h.tool.handler(ctx, { issue_type: 'Production', items: [{ product_id: 'p1', quantity: 0 }] })).rejects.toThrow(/quantity/);
    await expect(h.tool.handler({ user, companyId: 'c1' }, { issue_type: 'Production', items: [{ product_id: 'p1', quantity: 1 }] })).rejects.toThrow(/chat conversation/);
  });

  it('keeps the issue as an open list when a product is not surely known', async () => {
    const h = harness();
    h.products.list.mockResolvedValue({ data: [bolt, { ...bolt, id: 'p2', productCode: 'BOLT-10', description: 'Bolt M10' }] });
    const result = (await h.tool.handler(ctx, { issue_type: 'Production', items: [{ product_query: 'bolt', quantity: 1 }] })) as { summary: string };
    expect(result.summary).toBe('open lines');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('on approval creates and posts with keys from the task step, and replays safely', async () => {
    const h = harness();
    const payload = { shopId: 'shop-1', giDate: '2026-12-01', issueType: 'Production', items: [{ productId: 'p1', productLabel: 'Bolt', quantity: 5, uom: 'PCS' }] };
    const result = await h.runner.run(user, payload, { id: 'task-1' }, { order: 1 });
    expect(h.goodsIssues.create).toHaveBeenCalledWith(user, expect.objectContaining({ shopId: 'shop-1', items: [{ productId: 'p1', quantity: 5, uom: 'PCS' }] }), 'agent-task:task-1:1');
    expect(h.goodsIssues.post).toHaveBeenCalledWith(user, 'gi-1', 'agent-task:task-1:1');
    expect(() => h.runner.verify(result)).not.toThrow();
    expect(h.runner.describe(result)).toContain('GI-0001');
    // A replayed create that already posted is not posted again.
    h.goodsIssues.create.mockResolvedValue({ id: 'gi-1', giNumber: 'GI-0001', status: 'POSTED' });
    h.goodsIssues.post.mockClear();
    await h.runner.run(user, payload, { id: 'task-1' }, { order: 1 });
    expect(h.goodsIssues.post).not.toHaveBeenCalled();
    expect(() => h.runner.verify({ id: 'gi-1', status: 'DRAFT' })).toThrow();
  });
});
