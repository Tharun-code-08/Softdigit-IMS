import { NotFoundException } from '@nestjs/common';
import { RECEIVE_GOODS_FLOW_JSON } from './receive-goods.flow';
import { ReceiveGoodsFormService } from './receive-goods-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', permissions: ['goods_receipt:create'] } as never;

const po = (over: Record<string, unknown> = {}) => ({
  id: 'po1', poNumber: 'PO-00042', status: 'CONFIRMED', supplier: 'Anand Foods', shopId: 's1',
  items: [
    { productId: 'p1', orderQty: 10, rate: '100.00', product: { description: 'Basmati rice 5kg', productCode: 'RICE1' } },
    { productId: 'p2', orderQty: 4, rate: '180.00', product: { description: 'Sugar 50kg', productCode: 'SUG1' } },
    { productId: 'p3', orderQty: 2, rate: '50.00', product: { description: 'Salt 1kg', productCode: 'SALT1' } },
  ],
  receiptProgress: [
    { productId: 'p1', remainingQty: 10 },
    { productId: 'p2', remainingQty: 3 },
    { productId: 'p3', remainingQty: 0 },
  ],
  ...over,
});

function build(options: { flowId?: string | null; mode?: string; missing?: string | null; moduleOn?: boolean; po?: unknown; getError?: Error; locations?: unknown[]; pages?: Record<string, unknown[]> } = {}) {
  const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_RECEIVE_GOODS_ID: options.flowId === null ? undefined : (options.flowId ?? '999'), WHATSAPP_FLOWS_MODE: options.mode };
  const prisma = {
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', uom: 'BAG', isSerialised: false, expiryTracking: 'OPTIONAL' }, { id: 'p2', uom: 'KG', isSerialised: false, expiryTracking: 'MANDATORY' }]) },
    storageLocation: { findMany: jest.fn().mockResolvedValue(options.locations ?? [{ id: 'l1', code: 'A', name: 'Rack A' }, { id: 'l2', code: 'B', name: null }]) },
  };
  const purchaseOrders = {
    get: options.getError ? jest.fn().mockRejectedValue(options.getError) : jest.fn().mockResolvedValue(options.po ?? po()),
    list: jest.fn(async (_u: unknown, q: { lifecycle: string }) => ({ data: options.pages?.[q.lifecycle] ?? [] })),
  };
  const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-rg', sessionId: 'sess', expiresAt: new Date() }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'goods_receipt:create' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(options.missing ?? null);
  const service = new ReceiveGoodsFormService(prisma as never, purchaseOrders as never, sessions as never, modules as never, registry as never, { get: (k: string) => cfg[k] } as never);
  return { service, prisma, purchaseOrders, sessions, modules, registry };
}

afterEach(() => jest.restoreAllMocks());

describe('ReceiveGoodsFormService.open', () => {
  it('is not offered until its Flow id is set, or to someone who may not receive goods, or when the module is off; nothing is read', async () => {
    for (const options of [{ flowId: null }, { missing: 'goods_receipt:create' }, { moduleOn: false }]) {
      jest.restoreAllMocks();
      const h = build(options);
      await expect(h.service.open(link, user, 'conv1', 'po1')).resolves.toBeNull();
      expect(h.purchaseOrders.get).not.toHaveBeenCalled();
      expect(h.sessions.open).not.toHaveBeenCalled();
    }
    expect(build({ flowId: null }).service.isAvailable('c1')).toBe(false);
  });

  it('asks the goods receipt permission and the goods receipts module', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1', 'po1');
    expect(h.registry.get).toHaveBeenCalledWith('create_goods_receipt');
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's1', 'goods-receipts');
  });

  it('an order that is not theirs or is gone is said in a line; any other failure is not hidden', async () => {
    await expect(build({ getError: new NotFoundException() }).service.open(link, user, 'conv1', 'po-x')).resolves.toEqual({ body: 'I couldn’t find that purchase order any more.' });
    await expect(build({ getError: new Error('database is down') }).service.open(link, user, 'conv1', 'po1')).rejects.toThrow('database is down');
  });

  it('only a confirmed order can be received, and one with nothing left says so', async () => {
    const draft = await build({ po: po({ status: 'DRAFT' }) }).service.open(link, user, 'conv1', 'po1');
    expect(draft).toEqual({ body: expect.stringContaining('only confirmed orders can be received') });
    const done = build({ po: po({ receiptProgress: [{ productId: 'p1', remainingQty: 0 }, { productId: 'p2', remainingQty: 0 }, { productId: 'p3', remainingQty: 0 }] }) });
    await expect(done.service.open(link, user, 'conv1', 'po1')).resolves.toEqual({ body: expect.stringContaining('already fully received') });
    expect(done.sessions.open).not.toHaveBeenCalled();
  });

  it('opens with a numbered line for each order line still to receive, the quantity left as the quantity to receive', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1', 'po1');
    expect(reply).toMatchObject({ body: expect.stringContaining('PO-00042 from Anand Foods'), flow: { flowKey: 'receive_goods', flowId: '999', token: 'tok-rg', cta: 'Receive goods', screen: 'RECEIVE_GOODS', mode: 'published' } });
    const data = reply!.flow!.data as Record<string, unknown>;
    expect(data).toMatchObject({ heading: 'Receive goods against PO-00042', init_items: '1) Basmati rice 5kg, 10\n2) Sugar 50kg, 3', storage_visible: true, storage_required: true, init_storage: '', init_supplier_ref: '', init_remarks: '' });
    expect(data.storage_locations).toEqual([{ id: 'l1', title: 'Rack A' }, { id: 'l2', title: 'B' }]);
  });

  it.each([
    [3, [7, 5], '1) Basmati rice 5kg, 7\n2) Basmati rice 5kg, 5', [[7, 100], [5, 90]]],
    [12, [0, 3], '1) Basmati rice 5kg, 3', [[3, 90]]],
  ])('offers each line of one product its own rest, at its own price: %d of 10 and 5 have come', async (_came, [first, second], shown, remembered) => {
    const product = { description: 'Basmati rice 5kg', productCode: 'RICE1' };
    const items = [{ productId: 'p1', orderQty: 10, rate: '100.00', product }, { productId: 'p1', orderQty: 5, rate: '90.00', product }];
    const h = build({ po: po({ items, receiptProgress: [{ productId: 'p1', remainingQty: first }, { productId: 'p1', remainingQty: second }] }) });
    const reply = await h.service.open(link, user, 'conv1', 'po1');
    expect(reply!.flow!.data).toMatchObject({ init_items: shown });
    const { lines } = h.sessions.open.mock.calls[0][0].context as { lines: Array<{ remaining: number; rate: number }> };
    expect(lines.map(({ remaining, rate }) => [remaining, rate])).toEqual(remembered);
  });

  it('remembers the order, the shop, what was offered, and each line with what the draft needs; the order is not in the form', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1', 'po1');
    const { context, flowKey } = h.sessions.open.mock.calls[0][0];
    expect(flowKey).toBe('receive_goods');
    expect(context).toEqual({
      poId: 'po1', poNumber: 'PO-00042', shopId: 's1', locations: ['l1', 'l2'], shown: 2,
      lines: [
        { n: 1, productId: 'p1', name: 'Basmati rice 5kg', remaining: 10, rate: 100, uom: 'BAG', serialised: false, expiry: 'OPTIONAL' },
        { n: 2, productId: 'p2', name: 'Sugar 50kg', remaining: 3, rate: 180, uom: 'KG', serialised: false, expiry: 'MANDATORY' },
      ],
    });
  });

  it('declares exactly the keys the Flow JSON’s screen declares: the two cannot drift apart', async () => {
    const reply = await build().service.open(link, user, 'conv1', 'po1');
    expect(Object.keys(reply!.flow!.data).sort()).toEqual(Object.keys(RECEIVE_GOODS_FLOW_JSON.screens[0]!.data).sort());
  });

  it('a warehouse with one location uses it without asking; with none, the dropdown holds a hidden placeholder', async () => {
    const one = await build({ locations: [{ id: 'l1', code: 'A', name: 'Rack A' }] }).service.open(link, user, 'conv1', 'po1');
    expect(one!.flow!.data).toMatchObject({ storage_visible: false, storage_required: false, init_storage: 'l1' });
    const none = await build({ locations: [] }).service.open(link, user, 'conv1', 'po1');
    expect(none!.flow!.data).toMatchObject({ storage_visible: false, storage_required: false, storage_locations: [{ id: 'none', title: 'No storage location' }], init_storage: '' });
  });

  it('reads the locations of the order’s warehouse only, and the products of its lines', async () => {
    const h = build();
    await h.service.open(link, user, 'conv1', 'po1');
    expect(h.prisma.storageLocation.findMany.mock.calls[0][0].where).toEqual({ shopId: 's1', isActive: true });
    expect(h.prisma.product.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['p1', 'p2'] } });
  });

  it('with no progress recorded yet, every line is still to receive at its ordered quantity', async () => {
    const h = build({ po: po({ receiptProgress: [] }) });
    const data = (await h.service.open(link, user, 'conv1', 'po1'))!.flow!.data as { init_items: string };
    expect(data.init_items).toBe('1) Basmati rice 5kg, 10\n2) Sugar 50kg, 4\n3) Salt 1kg, 2');
  });

  it('shows as many lines as fit and says how many were left for the next receipt', async () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ productId: `p${i}`, orderQty: 5, rate: 10, product: { description: `Product number ${i} of the order` } }));
    const h = build({ po: po({ items, receiptProgress: [] }) });
    h.prisma.product.findMany.mockResolvedValue([]);
    const reply = await h.service.open(link, user, 'conv1', 'po1');
    const data = reply!.flow!.data as { init_items: string; note: string };
    const { context } = h.sessions.open.mock.calls[0][0];
    expect(context.shown).toBeLessThan(40);
    expect(context.lines).toHaveLength(40);
    expect(data.init_items.split('\n')).toHaveLength(context.shown);
    expect(data.note).toContain(`Showing the first ${context.shown} of 40 lines`);
  });

  it('starting values the person gave (after a problem) win; a location that was not offered is dropped; the items are kept as typed', async () => {
    const h = build();
    const reply = await h.service.open(link, user, 'conv1', 'po1', { items: '1) x, 4', storageLocationId: 'l-other', supplierRef: 'INV-1', remarks: 'by van' });
    expect(reply!.flow!.data).toMatchObject({ init_items: '1) x, 4', init_storage: '', init_supplier_ref: 'INV-1', init_remarks: 'by van' });
    const kept = await build().service.open(link, user, 'conv1', 'po1', { storageLocationId: 'l2' });
    expect(kept!.flow!.data).toMatchObject({ init_storage: 'l2' });
  });

  it('keeps to Meta’s limits: a heading of 80 characters at most, location titles 30, 200 options', async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ id: `l${i}`, code: `C${i}`, name: `Location number ${i} with a long label` }));
    const h = build({ po: po({ poNumber: 'PO-' + 'X'.repeat(90) }), locations: many });
    const data = (await h.service.open(link, user, 'conv1', 'po1'))!.flow!.data as { heading: string; storage_locations: Array<{ title: string }> };
    expect(data.heading.length).toBeLessThanOrEqual(FLOW_LIMITS.heading);
    expect(data.storage_locations).toHaveLength(FLOW_LIMITS.options);
    for (const l of data.storage_locations) expect(l.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
    expect((h.sessions.open.mock.calls[0][0].context as { locations: string[] }).locations).toHaveLength(FLOW_LIMITS.options);
  });

  it('can open the unpublished version for testing', async () => {
    expect((await build({ mode: 'draft' }).service.open(link, user, 'conv1', 'po1'))!.flow!.mode).toBe('draft');
  });
});

describe('ReceiveGoodsFormService.findReceivable', () => {
  const row = (id: string, poNumber: string, date: string, left: number[]) => ({ id, poNumber, supplier: 'Anand Foods', poDate: date, items: left.map(() => ({})), receiptProgress: left.map((q) => ({ remainingQty: q })) });

  it('lists confirmed and part-received orders that still have something to receive, newest first', async () => {
    const h = build({ pages: { CONFIRMED: [row('a', 'PO-1', '2026-12-01', [5]), row('c', 'PO-3', '2026-12-10', [0, 0])], PARTIALLY_RECEIVED: [row('b', 'PO-2', '2026-12-05', [0, 2, 3])] } });
    const out = await h.service.findReceivable(user);
    expect(out.map((p) => [p.poNumber, p.linesLeft])).toEqual([['PO-2', 2], ['PO-1', 1]]);
    expect(h.purchaseOrders.list).toHaveBeenCalledWith(user, { lifecycle: 'CONFIRMED', limit: 10 });
    expect(h.purchaseOrders.list).toHaveBeenCalledWith(user, { lifecycle: 'PARTIALLY_RECEIVED', limit: 10 });
  });

  it('by number: "42" is PO-00042, not PO-00142', async () => {
    const h = build({ pages: { CONFIRMED: [row('a', 'PO-00142', '2026-12-09', [1]), row('b', 'PO-00042', '2026-12-01', [1]), row('c', 'PO-00043', '2026-12-02', [1])] } });
    const out = await h.service.findReceivable(user, '42');
    expect(out.map((p) => p.poNumber)).toEqual(['PO-00042']);
    expect(h.purchaseOrders.list).toHaveBeenCalledWith(user, { lifecycle: 'CONFIRMED', limit: 40, search: '42' });
  });

  it('nothing receivable is an empty list', async () => {
    await expect(build().service.findReceivable(user)).resolves.toEqual([]);
  });

  it('an order with no progress recorded counts all its lines as left, and a missing date sorts last', async () => {
    const h = build({ pages: { CONFIRMED: [{ id: 'a', poNumber: 'PO-1', supplier: 'S', items: [{}, {}], receiptProgress: [] }, row('b', 'PO-2', '2026-12-01', [1])] } });
    const out = await h.service.findReceivable(user);
    expect(out.map((p) => [p.poNumber, p.linesLeft])).toEqual([['PO-2', 1], ['PO-1', 2]]);
  });
});
