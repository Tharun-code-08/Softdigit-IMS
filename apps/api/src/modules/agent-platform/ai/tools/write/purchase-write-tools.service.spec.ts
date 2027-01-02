import { ConflictException } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { recordChanged } from '@/common/utils/record-version';
import { PreCommitTaskStepError } from '../../../tasks/task-executor.service';
import { claimsDraftMade } from '../../reply-guard';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { PurchaseWriteToolsService } from './purchase-write-tools.service';
import { finderOver, partiesOver } from '../finders.testing';

const user = {
  id: 'u1',
  shopId: 'shop-1',
  companyId: 'c1',
  tenantShopIds: ['shop-1'],
  permissions: ['purchase_order:create', 'product:read'],
} as unknown as RequestUser;

const reporter = { ...user, permissions: ['purchase_order:create', 'product:read', 'report:view'] } as unknown as RequestUser;
const reporterCtx: AgentToolContext = { user: reporter, companyId: 'c1', conversationId: 'conv-1', linkId: 'link-1' };

const ctx: AgentToolContext = {
  user,
  companyId: 'c1',
  conversationId: 'conv-1',
  linkId: 'link-1',
};

const pen = { id: 'p1', productCode: 'PEN-01', description: 'Blue Pen', purchasePrice: 8 };
const pencil = { id: 'p2', productCode: 'PCL-01', description: 'Pencil', purchasePrice: 4 };

function buildHarness() {
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn() };
  const tasks = {
    createDraft: jest.fn(async (input: Record<string, unknown>) => ({
      id: 'task-1',
      taskNumber: 421,
      status: 'WAITING_APPROVAL',
      summary: input.summary,
    })),
  };
  const products = {
    get: jest.fn().mockResolvedValue(pen),
    list: jest.fn().mockResolvedValue({ data: [pen] }),
  };
  const shops = { list: jest.fn().mockResolvedValue({ data: [{ id: 'shop-1', shopName: 'Main' }] }) };
  const purchaseOrders = { create: jest.fn().mockResolvedValue({ id: 'po1', poNumber: 'PO-1', totalValue: 200 }), get: jest.fn(), confirm: jest.fn() };
  const documents = { find: jest.fn(), byId: jest.fn() };
  // Two products below their minimum, one that is not, one that sells fast but is above its minimum.
  const reports = {
    reorderIntelligence: jest.fn().mockResolvedValue({
      items: [
        { productId: 'p1', currentStock: 4, minStockLevel: 20, suggestedOrderQty: 16 },
        { productId: 'p2', currentStock: 1, minStockLevel: 5, suggestedOrderQty: 9 },
        { productId: 'p3', currentStock: 50, minStockLevel: 10, suggestedOrderQty: 0 },
        { productId: 'p4', currentStock: 30, minStockLevel: 10, suggestedOrderQty: 25 },
      ],
    }),
  };

  const service = new PurchaseWriteToolsService(
    registry,
    executor as never,
    tasks as never,
    shops as never,
    purchaseOrders as never,
    { assertTrialDocumentCap: jest.fn().mockResolvedValue(undefined) } as never,
    reports as never,
    finderOver(products),
    { draftOpen: jest.fn().mockResolvedValue({ task_number: 1, summary: 'open lines' }) } as never,
    partiesOver({}),
    documents as never,
  );
  service.onModuleInit();
  const tool = registry.get('purchase.create_po')!;
  return { registry, executor, tasks, products, shops, purchaseOrders, reports, documents, tool };
}

describe('PurchaseWriteToolsService — create_purchase_order tool', () => {
  it('registers under both the wire name and the domain.action id with Phase 3 metadata', () => {
    const h = buildHarness();
    expect(h.registry.get('create_purchase_order')).toBe(h.tool);
    expect(h.tool.confirmationRequired).toBe(true);
    expect(h.tool.auditRequired).toBe(true);
    expect(h.tool.requiredPermission).toBe('purchase_order:create');
    expect(h.tool.featureFlag).toBe('purchase');
    expect(h.tool.requiredModule).toBe('purchase-orders');
    expect(h.executor.registerRunner).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'purchase.create_po' }),
    );
  });

  it('drafts a task (never creates the PO) with a service-shaped payload', async () => {
    const h = buildHarness();
    const result = (await h.tool.handler(ctx, {
      supplier: 'Acme Traders',
      items: [{ product_query: 'pen', quantity: 25 }],
    })) as { task_number: number; status: string; summary: string };

    expect(h.purchaseOrders.create).not.toHaveBeenCalled();
    expect(result.task_number).toBe(421);
    expect(result.status).toBe('WAITING_APPROVAL');
    expect(result.summary).toContain('Acme Traders');
    expect(result.summary).toMatch(/25 \w+ × Blue Pen \(PEN-01\)/);

    expect(h.tasks.createDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'c1',
        conversationId: 'conv-1',
        requestedById: 'u1',
        type: 'purchase.create_po',
        steps: ['purchase.create_po'],
        payload: expect.objectContaining({
          shopId: 'shop-1',
          supplier: 'Acme Traders',
          items: [{ productId: 'p1', orderQty: 25, rate: 8 }],
        }),
      }),
    );
  });

  it('defaults the rate to the product purchase price and honors an explicit rate', async () => {
    const h = buildHarness();
    await h.tool.handler(ctx, {
      supplier: 'Acme',
      items: [{ product_id: 'p1', quantity: 10, rate: 9.5 }],
    });
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: { items: unknown[] } }).payload;
    expect(payload.items).toEqual([{ productId: 'p1', orderQty: 10, rate: 9.5 }]);
  });

  it('keeps the order as an open list when a product is not surely known', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [pen, pencil] });
    const result = (await h.tool.handler(ctx, {
      supplier: 'Acme',
      items: [{ product_query: 'pe', quantity: 5 }],
    })) as { summary?: string };

    expect(result.summary).toBe('open lines');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('resolves an ambiguous list via an exact code match', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [pen, pencil] });
    await h.tool.handler(ctx, {
      supplier: 'Acme',
      items: [{ product_query: 'PEN-01', quantity: 5 }],
    });
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: { items: Array<{ productId: string }> } })
      .payload;
    expect(payload.items[0].productId).toBe('p1');
  });

  it('keeps the order as an open list when no product matches', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [] });
    const result = (await h.tool.handler(ctx, {
      supplier: 'Acme',
      items: [{ product_query: 'ghost', quantity: 5 }],
    })) as { summary?: string };
    expect(result.summary).toBe('open lines');
  });

  it('rejects future PO dates and missing conversation context', async () => {
    const h = buildHarness();
    await expect(
      h.tool.handler(ctx, {
        supplier: 'Acme',
        po_date: '2999-01-01',
        items: [{ product_id: 'p1', quantity: 1 }],
      }),
    ).rejects.toThrow(/future/);
    await expect(
      h.tool.handler({ user } as AgentToolContext, {
        supplier: 'Acme',
        items: [{ product_id: 'p1', quantity: 1 }],
      }),
    ).rejects.toThrow(/conversation/);
  });

  it('step runner executes through PurchaseOrdersService with a deterministic idempotency key', async () => {
    const h = buildHarness();
    const runner = h.executor.registerRunner.mock.calls[0][0] as {
      run: (u: unknown, p: unknown, t: unknown, s: unknown) => Promise<unknown>;
      verify: (r: unknown) => void;
      describe: (r: unknown) => string;
    };

    const result = await runner.run(
      user,
      { shopId: 'shop-1', supplier: 'Acme', items: [] },
      { id: 'task-1' },
      { order: 1 },
    );
    expect(h.purchaseOrders.create).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ supplier: 'Acme', idempotencyKey: 'agent-task:task-1:1' }),
    );
    expect(() => runner.verify(result)).not.toThrow();
    expect(() => runner.verify({})).toThrow(/unexpected result/);
    expect(runner.describe(result)).toContain('PO-1');
  });
});

describe('PurchaseWriteToolsService — a purchase order from low stock, some of it on order', () => {
  const LOW = { from_low_stock: true, supplier: 'Acme Foods' };
  const penLow = { productId: 'p1', productCode: 'PEN-01', name: 'Blue Pen', currentStock: 4, minStockLevel: 20, suggestedOrderQty: 16 };
  const pencilLow = { productId: 'p2', productCode: 'PCL-01', name: 'Pencil', currentStock: 1, minStockLevel: 5, suggestedOrderQty: 9 };
  function low(...items: object[]) {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [pen, pencil] });
    h.reports.reorderIntelligence.mockResolvedValue({ items });
    return { ...h, ask: async (more: object = {}) => (await h.tool.handler(reporterCtx, { ...LOW, ...more })) as { summary?: string; clarify?: string; tell_the_person?: string } };
  }
  const ordered = (h: ReturnType<typeof low>) => (h.tasks.createDraft.mock.calls[0]![0].payload as { items: { productId: string; orderQty: number }[]; remarks?: string });

  it('orders only the rest of what is on order, leaves out what is covered, and says both on the draft', async () => {
    const h = low({ ...penLow, onOrder: 10, onDraftOrder: 4 }, { ...pencilLow, onOrder: 9, onDraftOrder: 0 });
    const { summary } = await h.ask();
    expect(h.reports.reorderIntelligence).toHaveBeenCalledWith(reporter, expect.objectContaining({ with_orders: true }));
    expect(ordered(h).items.map((i) => [i.productId, i.orderQty])).toEqual([['p1', 6]]);
    expect(summary).toContain('On order already, and not ordered again: 10 × Blue Pen (PEN-01), 4 of it on an order that is not confirmed yet; 9 × Pencil (PCL-01).');
    // The words are for the person, and not for the supplier, who reads the remarks.
    expect(ordered(h)).not.toHaveProperty('remarks');
  });

  it('says nothing of it when nothing is on order', async () => {
    const h = low({ ...penLow, onOrder: 0, onDraftOrder: 0 });
    expect((await h.ask()).summary).not.toMatch(/on order/i);
    expect(ordered(h).items).toMatchObject([{ productId: 'p1', orderQty: 16 }]);
  });

  it('drafts nothing when everything low is on order, and does not say that nothing is low', async () => {
    const h = low({ ...penLow, onOrder: 16, onDraftOrder: 16 });
    const { clarify } = await h.ask();
    // The person is told this, and no draft was made.
    expect(claimsDraftMade(clarify!)).toBe(false);
    expect(clarify).not.toMatch(/draft/i);
    expect(clarify).toMatch(/is on order already[\s\S]*16 × Blue Pen \(PEN-01\)/);
    expect(clarify).not.toMatch(/Nothing in this store/);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('orders a product that the person gave by its name once, and does not say of it that it is not ordered', async () => {
    const h = low({ ...penLow, onOrder: 10, onDraftOrder: 0 }, { ...pencilLow, onOrder: 0, onDraftOrder: 0 });
    const { summary } = await h.ask({ items: [{ product_query: 'Blue Pen', quantity: 100 }] });
    expect(ordered(h).items.map((i) => [i.productId, i.orderQty])).toEqual([['p1', 100], ['p2', 9]]);
    expect(summary).not.toMatch(/on order/i);
  });

  it('has room for thirty products that are still to order, and names ten that are not', async () => {
    const many = Array.from({ length: 45 }, (_, n) => ({ ...penLow, productId: `q${n}`, productCode: `Q-${n}`, name: `Pen ${n}`, onOrder: n < 12 ? 16 : 0 }));
    const h = low(...many);
    h.products.list.mockResolvedValue({ data: many.map(({ productId, productCode, name }) => ({ id: productId, productCode, description: name, purchasePrice: 8 })) });
    const { summary } = await h.ask();
    expect(ordered(h).items.map((i) => i.productId)).toEqual(many.slice(12, 42).map((i) => i.productId));
    expect(summary).toContain('16 × Pen 9 (Q-9); and 2 more.');
    expect(summary).not.toContain('Pen 10 (Q-10)');
  });

  it('gives the words with a list that has open lines, as such a list cannot hold them', async () => {
    const h = low({ ...penLow, onOrder: 10, onDraftOrder: 0 });
    const answer = await h.ask({ items: [{ product_query: 'ghost', quantity: 5 }] });
    expect(answer).toMatchObject({ summary: 'open lines', tell_the_person: expect.stringContaining('10 × Blue Pen') });
  });
});

describe('PurchaseWriteToolsService — a purchase order from low stock', () => {
  it('drafts one line per product below its minimum, in the suggested quantity, and nothing for the rest', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [pen, pencil] });
    const out = (await h.tool.handler(reporterCtx, { supplier: 'Acme Foods', from_low_stock: true })) as { task_number: number };
    expect(out.task_number).toBe(421);
    expect(h.reports.reorderIntelligence).toHaveBeenCalledWith(reporter, expect.objectContaining({ shop_id: 'shop-1' }));
    const payload = h.tasks.createDraft.mock.calls[0]![0].payload as { items: { productId: string; orderQty: number; rate: number }[] };
    expect(payload.items).toEqual([
      { productId: 'p1', orderQty: 16, rate: 8 },
      { productId: 'p2', orderQty: 9, rate: 4 },
    ]);
  });

  it('keeps a line the person gave, and does not add that product a second time', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [pen, pencil] });
    await h.tool.handler(reporterCtx, { supplier: 'Acme Foods', from_low_stock: true, items: [{ product_id: 'p1', quantity: 100 }] });
    const items = (h.tasks.createDraft.mock.calls[0]![0].payload as { items: { productId: string; orderQty: number }[] }).items;
    expect(items.map((i) => [i.productId, i.orderQty])).toEqual([['p1', 100], ['p2', 9]]);
  });

  it('refuses someone who may not read reports: low stock is a report', async () => {
    const h = buildHarness();
    await expect(h.tool.handler(ctx, { supplier: 'Acme Foods', from_low_stock: true })).rejects.toThrow(/report:view/);
    expect(h.reports.reorderIntelligence).not.toHaveBeenCalled();
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('says so, and drafts nothing, when nothing is below its minimum', async () => {
    const h = buildHarness();
    h.reports.reorderIntelligence.mockResolvedValue({ items: [{ productId: 'p3', currentStock: 50, minStockLevel: 10, suggestedOrderQty: 0 }] });
    const out = (await h.tool.handler(reporterCtx, { supplier: 'Acme Foods', from_low_stock: true })) as { clarify: string };
    expect(out.clarify).toMatch(/nothing/i);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('still needs items when from_low_stock is not set', async () => {
    const h = buildHarness();
    await expect(h.tool.handler(reporterCtx, { supplier: 'Acme Foods' })).rejects.toThrow(/At least one item/);
  });
});

describe('PurchaseWriteToolsService — a supplier nobody gave', () => {
  it.each(['To be specified', 'TBD', 'unknown', 'N/A', 'none', '?', '—', 'the supplier', 'Not given', 'To be determined - please specify the supplier', 'Please specify the supplier', 'Not decided yet'])('refuses the placeholder %j and drafts nothing', async (supplier) => {
    const h = buildHarness();
    await expect(h.tool.handler(ctx, { supplier, items: [{ product_id: 'p1', quantity: 5 }] })).rejects.toThrow(/Ask the person which supplier/);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('refuses an empty supplier with a message that says to ask', async () => {
    const h = buildHarness();
    await expect(h.tool.handler(ctx, { supplier: '  ', items: [{ product_id: 'p1', quantity: 5 }] })).rejects.toThrow(/ask the person/);
  });

  it('still takes a real supplier whose name merely contains such a word', async () => {
    const h = buildHarness();
    const out = (await h.tool.handler(ctx, { supplier: 'Unknown Pleasures Traders', items: [{ product_id: 'p1', quantity: 5 }] })) as { task_number: number };
    expect(out.task_number).toBe(421);
  });
});

describe('PurchaseWriteToolsService: confirm_purchase_order', () => {
  const SEEN = '2027-01-02T04:05:06.789Z';
  const approver = { ...user, permissions: ['purchase_order:create', 'purchase_order:approve'] } as unknown as RequestUser;
  const order = (over: Record<string, unknown> = {}) => ({
    id: 'po-12', poNumber: 'PO-00012', poDate: '2026-12-30T00:00:00.000Z', shopId: 'shop-1', supplier: 'Acme Foods', oneTimeSupplierName: null, status: 'DRAFT', currency: 'INR',
    totalValue: 3300, updatedAt: SEEN, shop: { id: 'shop-1', shopName: 'Main' }, items: [{ id: 'l1' }, { id: 'l2' }], ...over,
  });
  const found = (over: Record<string, unknown> = {}) => ({ kind: 'purchase-order', id: 'po-12', number: 'PO-00012', party: 'Acme Foods', shop: 'Main', total: 3300, due: null, date: new Date('2026-12-30'), status: 'DRAFT', ...over });
  type Answer = { clarify?: string; summary?: string; candidates?: Array<{ po_id: string }> };

  function asked(input: Record<string, unknown>, items: unknown[] = [found()], po = order(), as = approver) {
    const h = buildHarness();
    h.documents.find.mockResolvedValue({ items, total: items.length });
    h.documents.byId.mockResolvedValue(found());
    h.purchaseOrders.get.mockResolvedValue(po);
    return { h, answer: h.registry.get('confirm_purchase_order')!.handler({ ...ctx, user: as }, input) as Promise<Answer> };
  }
  const runner = (h: ReturnType<typeof buildHarness>) =>
    h.executor.registerRunner.mock.calls.map(([one]) => one).find((one) => one.name === 'purchase.confirm_po') as { run: (...args: unknown[]) => Promise<unknown>; verify: (result: unknown) => void; describe: (result: unknown) => string };

  it('wants the right of the page, and the confirmation of the phone', () => {
    const tool = buildHarness().registry.get('confirm_purchase_order')!;
    expect(tool).toMatchObject({ id: 'purchase.confirm_po', requiredPermission: 'purchase_order:approve', requiredModule: 'purchase-orders', featureFlag: 'purchase', confirmationRequired: true, phoneConfirm: true });
    // With `stepUp` it would not be offered on WhatsApp.
    expect(tool.stepUp).toBeUndefined();
  });

  it('drafts it with what is confirmed, and confirms nothing', async () => {
    const { h, answer } = asked({ po_number: 'purchase order 12' });
    const { summary } = await answer;
    for (const words of ['PO-00012', 'Supplier: Acme Foods', 'Date: 2026-12-30', 'Shop: Main', 'Lines: 2', 'Total: ₹3,300', 'Nothing is sent to the supplier.']) expect(summary).toContain(words);
    expect(h.documents.find).toHaveBeenCalledWith(approver, { kind: 'purchase-order', number: '12', latest: false, outstanding: false });
    expect(h.tasks.createDraft).toHaveBeenCalledWith(expect.objectContaining({
      type: 'purchase.confirm_po', steps: ['purchase.confirm_po'],
      payload: { purchaseOrderId: 'po-12', poNumber: 'PO-00012', shopId: 'shop-1', seenAt: SEEN, requires: ['purchase_order:create'] },
    }));
    expect(h.purchaseOrders.confirm).not.toHaveBeenCalled();
  });

  it('gives the total in the currency of the order', async () => {
    expect((await asked({ po_number: '12' }, [found()], order({ currency: 'USD', totalValue: 1250 })).answer).summary).toContain('Total: USD 1,250');
  });

  it.each([
    ['one that is confirmed', [found({ status: 'CONFIRMED' })], order({ status: 'CONFIRMED' }), /PO-00012 is confirmed already/],
    ['one that was cancelled', [found({ status: 'CANCELLED' })], order({ status: 'CANCELLED' }), /PO-00012 is cancelled/],
    ['one without lines', [found()], order({ items: [] }), /no lines/],
    ['one that is not there', [], order(), /No purchase order has the number "12"/],
  ])('makes no draft for %s', async (_what, items, po, words) => {
    const { h, answer } = asked({ po_number: '12' }, items, po);
    expect((await answer).clarify).toMatch(words);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('asks which one when two shops have drafts with that number, and takes the only draft when the other is confirmed', async () => {
    const other = found({ id: 'po-77', shop: 'Chennai', party: 'Zenith Traders' });
    const both = asked({ po_number: '12' }, [found(), other]);
    const question = await both.answer;
    expect(question.clarify).toMatch(/Acme Foods \(Main.*Zenith Traders \(Chennai/);
    expect(question.candidates?.map((c) => c.po_id)).toEqual(['po-12', 'po-77']);
    expect(both.h.tasks.createDraft).not.toHaveBeenCalled();

    const one = asked({ po_number: '12' }, [found(), { ...other, status: 'CONFIRMED' }]);
    await one.answer;
    expect(one.h.purchaseOrders.get).toHaveBeenCalledWith(approver, 'po-12');
  });

  it('takes the id it was given after asking, and only of an order the person may open', async () => {
    const id = '3f6c1a52-8d4e-4b7a-9c05-1e2d7f8a6b90';
    const given = asked({ po_id: id });
    expect((await given.answer).summary).toContain('PO-00012');
    expect(given.h.documents.byId).toHaveBeenCalledWith(approver, 'purchase-order', id);
    expect(given.h.documents.find).not.toHaveBeenCalled();
    const h = buildHarness();
    h.documents.byId.mockResolvedValue(null);
    expect(await h.registry.get('confirm_purchase_order')!.handler({ ...ctx, user: approver }, { po_id: id })).toEqual({ clarify: expect.stringContaining('cannot open') });
    expect(h.purchaseOrders.get).not.toHaveBeenCalled();
  });

  it('asks when a number only contains what was typed', async () => {
    const { h, answer } = asked({ po_number: '12' }, [found({ number: 'PO-00123' })]);
    expect((await answer).clarify).toMatch(/Close to it: PO-00123/);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('refuses somebody who may approve orders and not make them, as the page does', async () => {
    const { h, answer } = asked({ po_number: '12' }, [found()], order(), { ...user, permissions: ['purchase_order:approve'] } as unknown as RequestUser);
    await expect(answer).rejects.toThrow('purchase_order:create');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('confirms the order as it was shown, under the key of the draft', async () => {
    const h = buildHarness();
    h.purchaseOrders.confirm.mockResolvedValue({ id: 'po-12', poNumber: 'PO-00012', status: 'CONFIRMED' });
    const made = await runner(h).run(approver, { purchaseOrderId: 'po-12', seenAt: SEEN }, { id: 'task-1' }, { order: 1 });
    expect(h.purchaseOrders.confirm).toHaveBeenCalledWith(approver, 'po-12', 'agent-task:task-1:1', new Date(SEEN));
    expect(() => runner(h).verify(made)).not.toThrow();
    expect(() => runner(h).verify({ id: 'po-12', status: 'DRAFT' })).toThrow();
    expect(runner(h).describe(made)).toContain('*PO-00012* confirmed');
  });

  it('says that the order was changed meanwhile, and leaves every other refusal as it is', async () => {
    const h = buildHarness();
    const run = () => runner(h).run(approver, { purchaseOrderId: 'po-12', seenAt: SEEN }, { id: 'task-1' }, { order: 1 });
    h.purchaseOrders.confirm.mockRejectedValueOnce(recordChanged('changed'));
    const refusal = await run().catch((err: unknown) => err);
    expect(refusal).toBeInstanceOf(PreCommitTaskStepError);
    expect((refusal as Error).message).toBe('This order was changed after I drafted this. Ask again.');
    const other = new ConflictException('the books of that month are closed');
    h.purchaseOrders.confirm.mockRejectedValueOnce(other);
    await expect(run()).rejects.toBe(other);
  });
});
