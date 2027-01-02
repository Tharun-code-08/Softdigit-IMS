import { encodePoRemarks } from '@/common/pdf/po-remarks';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { businessToday } from '../business-date';
import { GoodsReceiptWriteToolsService } from './goods-receipt-write-tools.service';
import { finderOver, partiesOver } from '../finders.testing';

const user = {
  id: 'u1',
  shopId: 'shop-1',
  companyId: 'c1',
  tenantShopIds: ['shop-1'],
  permissions: ['goods_receipt:create', 'product:read'],
} as unknown as RequestUser;

const ctx: AgentToolContext = {
  user,
  companyId: 'c1',
  conversationId: 'conv-1',
  linkId: 'link-1',
};

const bulb = { id: 'p1', productCode: 'ELEC0001', description: 'LED Bulb 9W', uom: 'PCS', purchasePrice: 100 };
const tube = { id: 'p2', productCode: 'ELEC0002', description: 'LED Tube 20W', uom: 'PCS', purchasePrice: 180 };

const rack = { id: 'loc-1', code: 'RACK-A', name: 'Rack A', isActive: true };
const bay = { id: 'loc-2', code: 'BAY-B', name: 'Bay B', isActive: true };
const PO_ID = '3f6c1a52-8d4e-4b7a-9c05-1e2d7f8a6b90';

function buildHarness() {
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn() };
  const tasks = {
    createDraft: jest.fn(async (input: Record<string, unknown>) => ({
      id: 'task-1',
      taskNumber: 600,
      status: 'WAITING_APPROVAL',
      summary: input.summary,
    })),
  };
  const products = {
    get: jest.fn().mockResolvedValue(bulb),
    list: jest.fn().mockResolvedValue({ data: [bulb] }),
  };
  const storageLocations = { list: jest.fn().mockResolvedValue([rack]) };
  const shops = { list: jest.fn().mockResolvedValue({ data: [{ id: 'shop-1', shopName: 'Main' }] }) };
  const goodsReceipts = {
    get: jest.fn(),
    list: jest.fn().mockResolvedValue({ data: [] }),
    post: jest.fn().mockResolvedValue({ id: 'gr1', grNumber: 'GR-1', status: 'POSTED' }),
    create: jest.fn().mockResolvedValue({
      id: 'gr1',
      grNumber: 'GR-1',
      items: [{ lineValue: 500 }],
    }),
  };

  const purchaseOrders = {
    get: jest.fn(),
    list: jest.fn().mockResolvedValue({ data: [] }),
  };
  const service = new GoodsReceiptWriteToolsService(
    registry,
    executor as never,
    tasks as never,
    products as never,
    storageLocations as never,
    shops as never,
    goodsReceipts as never,
    purchaseOrders as never,
    finderOver(products),
    { draftOpen: jest.fn().mockResolvedValue({ task_number: 1, summary: 'open lines' }) } as never,
    partiesOver({}),
  );
  service.onModuleInit();
  const tool = registry.get('purchase.create_gr')!;
  return { service, registry, executor, tasks, products, storageLocations, shops, goodsReceipts, purchaseOrders, tool };
}

describe('GoodsReceiptWriteToolsService — create_goods_receipt tool', () => {
  it('registers under both the wire name and the domain.action id with Phase 3 metadata', () => {
    const h = buildHarness();
    expect(h.registry.get('create_goods_receipt')).toBe(h.tool);
    expect(h.tool.confirmationRequired).toBe(true);
    expect(h.tool.auditRequired).toBe(true);
    expect(h.tool.requiredPermission).toBe('goods_receipt:create');
    expect(h.tool.featureFlag).toBe('purchase');
    expect(h.tool.requiredModule).toBe('goods-receipts');
    expect(h.registry.get('purchase.receive_po')?.requiredModule).toBe('goods-receipts');
    expect(h.executor.registerRunner).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'purchase.create_gr' }),
    );
  });

  it('drafts a task (never creates the GR) with a service-shaped payload including the storage location', async () => {
    const h = buildHarness();
    const result = (await h.tool.handler(ctx, {
      supplier_name: 'Acme Traders',
      items: [{ product_query: 'bulb', quantity: 5 }],
    })) as { task_number: number; status: string; summary: string };

    expect(h.goodsReceipts.create).not.toHaveBeenCalled();
    expect(result.task_number).toBe(600);
    expect(result.status).toBe('WAITING_APPROVAL');
    expect(result.summary).toContain('Acme Traders');
    expect(result.summary).toContain('5 PCS × LED Bulb 9W (ELEC0001)');
    expect(result.summary).toContain('RACK-A');

    expect(h.tasks.createDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'c1',
        conversationId: 'conv-1',
        requestedById: 'u1',
        type: 'purchase.create_gr',
        steps: ['purchase.create_gr'],
        payload: expect.objectContaining({
          shopId: 'shop-1',
          supplierName: 'Acme Traders',
          items: [
            {
              productId: 'p1',
              quantity: 5,
              uom: 'PCS',
              purchaseRate: 100,
              storageLocationId: 'loc-1',
            },
          ],
        }),
      }),
    );
  });

  it('defaults the rate to the product purchase price and honors explicit rate/uom/batch/expiry', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [{ ...bulb, units: [{ factor: 12, uom: { code: 'BOX' } }] }] });
    await h.tool.handler(ctx, {
      supplier_name: 'Acme',
      items: [
        {
          product_id: 'p1',
          quantity: 10,
          purchase_rate: 95,
          uom: 'BOX',
          batch_number: 'B-42',
          expiry_date: '2027-01-01',
        },
      ],
    });
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: { items: unknown[] } }).payload;
    expect(payload.items).toEqual([
      {
        productId: 'p1',
        quantity: 10,
        uom: 'BOX',
        purchaseRate: 95,
        storageLocationId: 'loc-1',
        batchNumber: 'B-42',
        expiryDate: '2027-01-01',
      },
    ]);
  });

  it('keeps the receipt as an open list when a box has no size, or a date is needed', async () => {
    const h = buildHarness();
    const box = (await h.tool.handler(ctx, { supplier_name: 'Acme', items: [{ product_id: 'p1', quantity: 2, uom: 'Box' }] })) as { summary?: string };
    h.products.list.mockResolvedValue({ data: [{ ...bulb, expiryTracking: 'MANDATORY' }] });
    const undated = (await h.tool.handler(ctx, { supplier_name: 'Acme', items: [{ product_id: 'p1', quantity: 2 }] })) as { summary?: string };
    expect([box.summary, undated.summary]).toEqual(['open lines', 'open lines']);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('never makes up an expiry date when none was given', async () => {
    const h = buildHarness();
    await h.tool.handler(ctx, {
      supplier_name: 'Acme',
      items: [{ product_id: 'p1', quantity: 4 }],
    });
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: { items: unknown[] } }).payload;
    expect(payload.items).toEqual([
      {
        productId: 'p1',
        quantity: 4,
        uom: 'PCS',
        purchaseRate: 100,
        storageLocationId: 'loc-1',
      },
    ]);
  });

  it('asks for clarification when multiple storage locations exist and none is specified', async () => {
    const h = buildHarness();
    h.storageLocations.list.mockResolvedValue([rack, bay]);
    const result = (await h.tool.handler(ctx, {
      supplier_name: 'Acme',
      items: [{ product_id: 'p1', quantity: 1 }],
    })) as { clarify?: string; candidates?: unknown[] };
    expect(result.clarify).toMatch(/Multiple storage locations/);
    expect(result.candidates).toHaveLength(2);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('resolves a storage location by code and reports when the shop has none', async () => {
    const h = buildHarness();
    h.storageLocations.list.mockResolvedValue([rack, bay]);
    await h.tool.handler(ctx, {
      supplier_name: 'Acme',
      storage_location: 'bay-b',
      items: [{ product_id: 'p1', quantity: 1 }],
    });
    const payload = (h.tasks.createDraft.mock.calls[0][0] as {
      payload: { items: Array<{ storageLocationId: string }> };
    }).payload;
    expect(payload.items[0].storageLocationId).toBe('loc-2');

    h.storageLocations.list.mockResolvedValue([]);
    const result = (await h.tool.handler(ctx, {
      supplier_name: 'Acme',
      items: [{ product_id: 'p1', quantity: 1 }],
    })) as { clarify?: string };
    expect(result.clarify).toMatch(/no active storage locations/);
  });

  it('keeps the receipt as an open list when a product is not surely known', async () => {
    const h = buildHarness();
    h.products.list.mockResolvedValue({ data: [bulb, tube] });
    const result = (await h.tool.handler(ctx, {
      supplier_name: 'Acme',
      items: [{ product_query: 'led', quantity: 5 }],
    })) as { summary?: string };
    expect(result.summary).toBe('open lines');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('passes purchase_order_id through and flags the link in the summary', async () => {
    const h = buildHarness();
    h.purchaseOrders.get.mockResolvedValue({ ...po, id: PO_ID });
    const result = (await h.tool.handler(ctx, {
      supplier_name: 'Acme',
      purchase_order_id: PO_ID,
      items: [{ product_id: 'p1', quantity: 2 }],
    })) as { summary: string };
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: { purchaseOrderId?: string } }).payload;
    expect(payload.purchaseOrderId).toBe(PO_ID);
    expect(h.purchaseOrders.get).toHaveBeenCalledWith(user, PO_ID);
    expect(result.summary).toContain('purchase order');
    expect(result.summary).not.toContain('GST');
  });

  it('finds the order by its number too, and asks when no order has it', async () => {
    const h = buildHarness();
    h.purchaseOrders.list.mockResolvedValueOnce({ data: [{ id: PO_ID, poNumber: 'PO-00042' }] });
    h.purchaseOrders.get.mockResolvedValue({ ...po, id: PO_ID });
    const receive = () => h.tool.handler(ctx, { supplier_name: 'Acme', purchase_order_id: 'PO-00042', items: [{ product_id: 'p1', quantity: 2 }] }) as Promise<{ clarify?: string }>;
    await receive();
    expect(h.tasks.createDraft.mock.calls[0][0]).toMatchObject({ payload: { purchaseOrderId: PO_ID } });
    expect((await receive()).clarify).toMatch(/No purchase order matches "PO-00042"/);
    expect(h.tasks.createDraft).toHaveBeenCalledTimes(1);
  });

  it('costs what the order says, not what the product card says, unless another price was said', async () => {
    const h = buildHarness();
    h.purchaseOrders.get.mockResolvedValue({ ...po, items: [{ ...po.items[0], rate: 92 }] });
    for (const said of [{}, { purchase_rate: 92 }, { purchase_rate: 90 }]) await h.tool.handler(ctx, { supplier_name: 'Acme', purchase_order_id: PO_ID, items: [{ product_id: 'p1', quantity: 2, ...said }] });
    const rates = h.tasks.createDraft.mock.calls.map(([{ payload }]) => (payload as { items: DraftedItems }).items[0].purchaseRate);
    expect(rates).toEqual([92, 92, 90]);
  });

  it('rejects future GR dates and missing conversation context', async () => {
    const h = buildHarness();
    await expect(
      h.tool.handler(ctx, {
        supplier_name: 'Acme',
        gr_date: '2999-01-01',
        items: [{ product_id: 'p1', quantity: 1 }],
      }),
    ).rejects.toThrow(/future/);
    await expect(
      h.tool.handler({ user } as AgentToolContext, {
        supplier_name: 'Acme',
        items: [{ product_id: 'p1', quantity: 1 }],
      }),
    ).rejects.toThrow(/conversation/);
  });

  it('step runner executes through GoodsReceiptsService with a deterministic idempotency key', async () => {
    const h = buildHarness();
    const runner = h.executor.registerRunner.mock.calls[0][0] as {
      run: (u: unknown, p: unknown, t: unknown, s: unknown) => Promise<unknown>;
      verify: (r: unknown) => void;
      describe: (r: unknown) => string;
    };

    const result = await runner.run(
      user,
      { shopId: 'shop-1', supplierName: 'Acme', items: [] },
      { id: 'task-1' },
      { order: 1 },
    );
    expect(h.goodsReceipts.create).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ supplierName: 'Acme', idempotencyKey: 'agent-task:task-1:1' }),
    );
    expect(() => runner.verify(result)).not.toThrow();
    expect(() => runner.verify({})).toThrow(/unexpected result/);
    expect(runner.describe(result)).toContain('GR-1');
    expect(runner.describe(result)).toContain('₹500');
  });
});

// The tool dates its draft in India time (business date), so the expected value is computed the same way:
// a UTC `new Date()` disagrees with it every night between 00:00 IST and 05:30 IST.
const today = businessToday();
const po = {
  id: 'po1',
  poNumber: 'PO-00042',
  status: 'CONFIRMED',
  supplier: 'Anand Foods',
  shopId: 'shop-1',
  items: [
    { productId: 'p1', orderQty: 10, rate: 100, product: { id: 'p1', description: 'LED Bulb 9W', productCode: 'ELEC0001' } },
    { productId: 'p2', orderQty: 4, rate: 180, product: { id: 'p2', description: 'LED Tube 20W', productCode: 'ELEC0002' } },
  ],
  receiptProgress: [
    { productId: 'p1', orderedQty: 10, receivedQty: 0, remainingQty: 10 },
    { productId: 'p2', orderedQty: 4, receivedQty: 1, remainingQty: 3 },
  ],
};
const form = { po_id: 'po1', storage_location_id: 'loc-1', lines: [{ productId: 'p1', quantity: 6 }, { productId: 'p2', quantity: 3, batchNumber: 'B7', expiryDate: '2028-03-31' }], full: false };

/** 10 of one product at 100 and 5 more of it at 90. What is left stands on each line, as the order gives it. */
const onTwoLines = (first: number, second: number) => ({
  items: [po.items[0], { ...po.items[0], orderQty: 5, rate: 90 }],
  receiptProgress: [first, second].map((remainingQty, index) => ({ productId: 'p1', orderedQty: [10, 5][index], receivedQty: 15 - first - second, remainingQty })),
});
type DraftedItems = Array<{ productId: string; quantity: number; purchaseRate: number }>;
const draftedItems = (h: ReturnType<typeof buildHarness>) =>
  (h.tasks.createDraft.mock.calls[0][0].payload as { items: DraftedItems }).items.map(({ productId, quantity, purchaseRate }) => [productId, quantity, purchaseRate]);

describe('a receipt for an order whose prices include GST', () => {
  /** 118 with 18% GST in it is 100, and 189 with 5% is 180. */
  const inclusive = {
    ...po,
    remarks: encodePoRemarks('Before Diwali', { pricesIncludeTax: true, lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 18 }, { lineIndex: 1, productId: 'p2', taxPercent: 5 }] }),
    items: [{ ...po.items[0], rate: 118 }, { ...po.items[1], rate: 189 }],
  };
  const SAID = 'The prices on the order include GST. Stock is valued without it.';
  function harness(order: Record<string, unknown> = {}) {
    const h = buildHarness();
    h.purchaseOrders.get.mockResolvedValue({ ...inclusive, ...order });
    return h;
  }

  it('costs the prices without it when all that is left is received', async () => {
    const h = harness();
    const out = (await h.registry.get('receive_purchase_order')!.handler(ctx, { po_id: 'po1' })) as { summary: string };
    expect(draftedItems(h)).toEqual([['p1', 10, 100], ['p2', 3, 180]]);
    expect(out.summary).toContain(SAID);
    expect(out.summary).toContain('Total: ₹1,540');
  });

  it('costs the same from the WhatsApp form, which remembers the prices of the order', async () => {
    const h = harness();
    const out = (await h.service.draftReceiptFromForm(ctx, { ...form, lines: [{ productId: 'p1', rate: 118, quantity: 6 }, { productId: 'p2', rate: 189, quantity: 3 }] })) as { summary: string };
    expect(draftedItems(h)).toEqual([['p1', 6, 100], ['p2', 3, 180]]);
    expect(out.summary).toContain(SAID);
  });

  it('costs the same when a part of it is received, also when the price of the order is said, and another price stays as it was said', async () => {
    const receive = async (line: Record<string, unknown>, order = {}) => {
      const h = harness(order);
      await h.tool.handler(ctx, { supplier_name: 'Acme', purchase_order_id: PO_ID, items: [{ product_id: 'p1', quantity: 6, ...line }] });
      return draftedItems(h);
    };
    for (const said of [{}, { purchase_rate: 118 }, { purchase_rate: '118/pcs' }]) expect(await receive(said)).toEqual([['p1', 6, 100]]);
    for (const other of [95, 100]) expect(await receive({ purchase_rate: other })).toEqual([['p1', 6, other]]);
    // The price of the second of two lines.
    const two = { items: [inclusive.items[0], { ...inclusive.items[0], rate: 59 }], remarks: encodePoRemarks('', { pricesIncludeTax: true, lineItemTaxes: [{ productId: 'p1', taxPercent: 18 }] }) };
    expect(await receive({ purchase_rate: 59 }, two)).toEqual([['p1', 6, 50]]);
  });

  it('costs the price of a box without it when boxes were ordered, also when boxes came or their price is said', async () => {
    // 600 is 508.47 without GST, and a piece of that box 42.3725.
    const boxes = { items: [{ ...po.items[0], orderQty: 24, rate: 50, entryRate: 600, entryFactor: 12 }], receiptProgress: [{ productId: 'p1', orderedQty: 24, receivedQty: 0, remainingQty: 24 }] };
    const all = harness(boxes);
    await all.registry.get('receive_purchase_order')!.handler(ctx, { po_id: 'po1' });
    expect(draftedItems(all)).toEqual([['p1', 24, 42.3725]]);
    for (const said of [{}, { purchase_rate: 600 }, { purchase_rate: '600/box' }]) {
      const h = harness(boxes);
      h.products.list.mockResolvedValue({ data: [{ ...bulb, units: [{ factor: 12, uom: { code: 'BOX' } }] }] });
      await h.tool.handler(ctx, { supplier_name: 'Acme', purchase_order_id: PO_ID, items: [{ product_id: 'p1', quantity: 2, uom: 'BOX', ...said }] });
      expect(draftedItems(h)).toEqual([['p1', 2, 508.47]]);
    }
  });

  it('counts a box as it was ordered, also when the box of the product was changed or taken away since', async () => {
    const boxes = { remarks: null, items: [{ ...po.items[0], orderQty: 24, rate: 50, entryUom: 'BOX', entryRate: 600, entryFactor: 12 }], receiptProgress: [{ productId: 'p1', orderedQty: 24, receivedQty: 0, remainingQty: 24 }] };
    for (const units of [[{ factor: 10, uom: { code: 'BOX' } }], []]) {
      const h = harness(boxes);
      h.products.list.mockResolvedValue({ data: [{ ...bulb, units }] });
      const { summary } = (await h.tool.handler(ctx, { supplier_name: 'Acme', purchase_order_id: PO_ID, items: [{ product_id: 'p1', quantity: 2, uom: 'BOX' }] })) as { summary: string };
      expect([draftedItems(h), summary]).toEqual([[['p1', 2, 600]], expect.stringContaining('2 BOX (24 ')]);
    }
  });
});

describe('GoodsReceiptWriteToolsService: receive_purchase_order', () => {
  function receive(order: Record<string, unknown>, product: Record<string, unknown> = bulb, permissions: string[] = user.permissions) {
    const h = buildHarness();
    h.purchaseOrders.get.mockResolvedValue({ ...po, ...order });
    h.products.get.mockResolvedValue(product);
    return { h, answer: h.registry.get('receive_purchase_order')!.handler({ ...ctx, user: { ...user, permissions } as AgentToolContext['user'] }, { po_id: 'po1' }) as Promise<{ summary?: string; clarify?: string }> };
  }

  it('drafts what is left on the order, and all of it when nothing has come', async () => {
    const partly = receive({});
    await partly.answer;
    expect(draftedItems(partly.h)).toEqual([['p1', 10, 100], ['p2', 3, 180]]);
    const untouched = receive({ receiptProgress: [] });
    await untouched.answer;
    expect(draftedItems(untouched.h)).toEqual([['p1', 10, 100], ['p2', 4, 180]]);
  });

  it('takes the rest of each line at its own price when one product stands on two', async () => {
    const three = receive(onTwoLines(7, 5));
    await three.answer;
    expect(draftedItems(three.h)).toEqual([['p1', 7, 100], ['p1', 5, 90]]);
    // 3 and not 3 and 3: the receipt would be refused.
    const twelve = receive(onTwoLines(0, 3));
    await twelve.answer;
    expect(draftedItems(twelve.h)).toEqual([['p1', 3, 90]]);
  });

  it('offers to confirm an order that is still a draft, only to somebody who may', async () => {
    const may = await receive({ status: 'DRAFT' }, bulb, ['goods_receipt:create', 'product:read', 'purchase_order:create', 'purchase_order:approve']).answer;
    expect(may.clarify).toMatch(/still a draft.*confirm_purchase_order.*create_goods_receipt/);
    const mayNot = await receive({ status: 'DRAFT' }, bulb, ['goods_receipt:create', 'product:read', 'purchase_order:create']).answer;
    expect(mayNot.clarify).toMatch(/by somebody who may confirm purchase orders.*create_goods_receipt/);
    expect(mayNot.clarify).not.toContain('confirm_purchase_order');
  });

  it('says so when nothing is left, and names a product without its expiry date once', async () => {
    const done = receive(onTwoLines(0, 0));
    expect((await done.answer).clarify).toMatch(/already fully received/);
    const dated = receive(onTwoLines(7, 5), { ...bulb, expiryTracking: 'MANDATORY' });
    expect((await dated.answer).clarify).toMatch(/^LED Bulb 9W cannot be received without an expiry date/);
    for (const { h } of [done, dated]) expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });
});

describe('GoodsReceiptWriteToolsService.draftReceiptFromForm', () => {
  function harness(over: Record<string, unknown> = {}) {
    const h = buildHarness();
    h.purchaseOrders.get.mockResolvedValue({ ...po, ...over });
    return h;
  }

  it('drafts a receipt against the order (never creates it) with the order link, partial type, batch, and only the expiry dates that were given', async () => {
    const h = harness();
    const out = (await h.service.draftReceiptFromForm(ctx, { ...form, supplier_ref: 'INV-77', remarks: 'by van' })) as { task_number: number; summary: string };
    expect(h.goodsReceipts.create).not.toHaveBeenCalled();
    expect(out.task_number).toBe(600);
    const draft = h.tasks.createDraft.mock.calls[0][0];
    expect(draft).toMatchObject({ companyId: 'c1', conversationId: 'conv-1', requestedById: 'u1', type: 'purchase.receive_po', steps: ['purchase.create_gr'] });
    expect(draft.payload).toMatchObject({ shopId: 'shop-1', supplierName: 'Anand Foods', purchaseOrderId: 'po1', receiptType: 'PARTIAL', supplierRef: 'INV-77', remarks: 'by van', grDate: today });
    expect((draft.payload as { items: unknown[] }).items).toEqual([
      { productId: 'p1', quantity: 6, uom: 'PCS', purchaseRate: 100, storageLocationId: 'loc-1' },
      { productId: 'p2', quantity: 3, uom: 'PCS', purchaseRate: 180, storageLocationId: 'loc-1', batchNumber: 'B7', expiryDate: '2028-03-31' },
    ]);
    expect(out.summary).toContain('part of *PO-00042*');
    expect(out.summary).toContain('6 PCS × LED Bulb 9W (ELEC0001)');
    expect(out.summary).toContain('(batch B7) (expires 2028-03-31)');
  });

  it('a full receipt says so, and gets a plain remark when none was given', async () => {
    const h = harness();
    await h.service.draftReceiptFromForm(ctx, { ...form, lines: [form.lines[0]!], full: true });
    const draft = h.tasks.createDraft.mock.calls[0][0];
    expect(draft.payload).toMatchObject({ receiptType: 'FULL', remarks: expect.stringContaining('Full receipt against PO-00042') });
    expect(draft.summary).toContain('all of *PO-00042*');
  });

  it('reads the order again now, as this person, and takes no more than is left on a line', async () => {
    const h = harness({ receiptProgress: [{ productId: 'p1', orderedQty: 10, receivedQty: 7, remainingQty: 3 }, po.receiptProgress[1]] });
    const out = await h.service.draftReceiptFromForm(ctx, form);
    expect(h.purchaseOrders.get).toHaveBeenCalledWith(user, 'po1');
    expect(out).toEqual({ clarify: expect.stringContaining('only 3 left on PO-00042, not 6') });
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('counts a product on two lines together, and takes each line at the price it had in the form', async () => {
    const lines = (first: number, second: number) => [{ productId: 'p1', rate: 100, quantity: first }, { productId: 'p1', rate: 90, quantity: second }];
    const all = harness(onTwoLines(7, 5));
    await all.service.draftReceiptFromForm(ctx, { ...form, lines: lines(7, 5), full: true });
    expect(draftedItems(all)).toEqual([['p1', 7, 100], ['p1', 5, 90]]);

    // Only the second of them came.
    const second = harness(onTwoLines(7, 5));
    await second.service.draftReceiptFromForm(ctx, { ...form, lines: [lines(0, 5)[1]!] });
    expect(draftedItems(second)).toEqual([['p1', 5, 90]]);

    // A form that was opened before more of it came offers too much.
    const older = harness(onTwoLines(0, 3));
    expect(await older.service.draftReceiptFromForm(ctx, { ...form, lines: lines(3, 3) })).toEqual({ clarify: expect.stringContaining('only 3 left on PO-00042, not 6') });
    expect(older.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('refuses an order that is not confirmed, a product no longer on it, an empty list and a location that is not the warehouse’s', async () => {
    expect(await harness({ status: 'CANCELLED' }).service.draftReceiptFromForm(ctx, form)).toEqual({ clarify: expect.stringContaining('only confirmed orders can be received') });
    expect(await harness().service.draftReceiptFromForm(ctx, { ...form, lines: [{ productId: 'p-gone', quantity: 1 }] })).toEqual({ clarify: expect.stringContaining('not on purchase order PO-00042') });
    expect(await harness().service.draftReceiptFromForm(ctx, { ...form, lines: [] })).toEqual({ clarify: 'Nothing was given to receive.' });
    expect(await harness().service.draftReceiptFromForm(ctx, { ...form, storage_location_id: 'loc-other' })).toEqual({ clarify: expect.stringContaining('not an active one of this order’s warehouse') });
    const inactive = harness();
    inactive.storageLocations.list.mockResolvedValue([{ ...rack, isActive: false }]);
    expect(await inactive.service.draftReceiptFromForm(ctx, form)).toEqual({ clarify: expect.stringContaining('not an active one') });
  });

  it('needs a chat to answer in', async () => {
    const h = harness();
    await expect(h.service.draftReceiptFromForm({ ...ctx, conversationId: undefined }, form)).rejects.toThrow('chat conversation');
  });
});

describe('GoodsReceiptWriteToolsService — post_goods_receipt', () => {
  const draftGr = { id: 'gr1', grNumber: 'GR-00007', status: 'DRAFT', supplierName: 'Anand Foods', shop: { shopName: 'Main' }, items: [{ quantity: '6', uom: 'PCS', batchNumber: 'B7', product: { description: 'LED Bulb 9W' } }, { quantity: 3, uom: 'PCS', product: { description: 'LED Tube 20W' } }] };

  it('is a tool with the same permission as creating a receipt, and a runner', () => {
    const h = buildHarness();
    const tool = h.registry.get('post_goods_receipt')!;
    expect(tool).toBe(h.registry.get('purchase.post_gr'));
    expect(tool).toMatchObject({ requiredPermission: 'goods_receipt:create', featureFlag: 'purchase', requiredModule: 'goods-receipts', confirmationRequired: true, auditRequired: true });
    expect(h.executor.registerRunner).toHaveBeenCalledWith(expect.objectContaining({ name: 'purchase.post_gr' }));
  });

  it('drafts posting a receipt that is still a draft, and says what it puts into stock; it posts nothing yet', async () => {
    const h = buildHarness();
    h.goodsReceipts.get.mockResolvedValue(draftGr);
    const out = (await h.service.draftPostGoodsReceipt(ctx, { gr_id: 'gr1' })) as { task_number: number; summary: string };
    expect(h.goodsReceipts.get).toHaveBeenCalledWith(user, 'gr1');
    expect(h.goodsReceipts.post).not.toHaveBeenCalled();
    expect(h.tasks.createDraft).toHaveBeenCalledWith(expect.objectContaining({ type: 'purchase.post_gr', payload: { goodsReceiptId: 'gr1', grNumber: 'GR-00007' }, steps: ['purchase.post_gr'] }));
    expect(out.summary).toContain('Post goods receipt GR-00007');
    expect(out.summary).toContain('- 6 PCS × LED Bulb 9W (batch B7)');
    expect(out.summary).toContain('puts these goods into stock now');
  });

  it('finds a receipt by its number', async () => {
    const h = buildHarness();
    h.goodsReceipts.list.mockResolvedValue({ data: [{ id: 'gr1', grNumber: 'GR-00007' }, { id: 'gr2', grNumber: 'GR-00070' }] });
    h.goodsReceipts.get.mockResolvedValue(draftGr);
    await h.service.draftPostGoodsReceipt(ctx, { gr_number: 'gr-00007' });
    expect(h.goodsReceipts.get).toHaveBeenCalledWith(user, 'gr1');
    h.goodsReceipts.list.mockResolvedValue({ data: [{ id: 'a', grNumber: 'GR-1' }, { id: 'b', grNumber: 'GR-2' }] });
    expect(await h.service.draftPostGoodsReceipt(ctx, { gr_number: 'GR' })).toEqual({ clarify: expect.stringContaining('Several goods receipts') });
    h.goodsReceipts.list.mockResolvedValue({ data: [] });
    expect(await h.service.draftPostGoodsReceipt(ctx, { gr_number: 'GR-9' })).toEqual({ clarify: expect.stringContaining('No goods receipt matches') });
  });

  it('a receipt already posted is said, not posted again; an empty one cannot be posted', async () => {
    const h = buildHarness();
    h.goodsReceipts.get.mockResolvedValue({ ...draftGr, status: 'POSTED' });
    expect(await h.service.draftPostGoodsReceipt(ctx, { gr_id: 'gr1' })).toEqual({ clarify: expect.stringContaining('already posted') });
    h.goodsReceipts.get.mockResolvedValue({ ...draftGr, items: [] });
    expect(await h.service.draftPostGoodsReceipt(ctx, { gr_id: 'gr1' })).toEqual({ clarify: expect.stringContaining('no lines to post') });
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('needs a number or an id, and a chat', async () => {
    const h = buildHarness();
    await expect(h.service.draftPostGoodsReceipt(ctx, {})).rejects.toThrow('gr_number or gr_id is required');
    await expect(h.service.draftPostGoodsReceipt({ ...ctx, conversationId: undefined }, { gr_id: 'x' })).rejects.toThrow('chat conversation');
  });

  it('the runner posts through the same service the Goods receipts page uses, with a key per step', async () => {
    const h = buildHarness();
    const runner = h.executor.registerRunner.mock.calls.map((c) => c[0]).find((r) => r.name === 'purchase.post_gr');
    const result = await runner.run(user, { goodsReceiptId: 'gr1' }, { id: 'task-9' }, { order: 1 }, {});
    expect(h.goodsReceipts.post).toHaveBeenCalledWith(user, 'gr1', 'agent-task:task-9:1');
    expect(() => runner.verify(result)).not.toThrow();
    expect(() => runner.verify({ id: 'gr1', status: 'DRAFT' })).toThrow('unexpected result');
    expect(runner.describe(result)).toBe('✅ Goods receipt *GR-1* posted: its goods are now in stock.');
    expect(runner.describe({ id: 'gr1', status: 'POSTED' })).toBe('✅ Goods receipt posted: its goods are now in stock.');
  });
});
