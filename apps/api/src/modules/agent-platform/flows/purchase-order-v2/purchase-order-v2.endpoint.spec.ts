import { FLOW_UNAVAILABLE_MESSAGE } from '../endpoint/flow-endpoint.service';
import { addLine, itemsData, orderData, PurchaseOrderFlowEndpoint, readContext } from './purchase-order-v2.endpoint';
import { itemsScreenId, MAX_ITEM_SCREENS } from '../item-chain';
import { ITEMS_SCREEN, ORDER_SCREEN, PURCHASE_ORDER_V2_FLOW, PURCHASE_ORDER_V2_FLOW_JSON, REVIEW_SCREEN } from './purchase-order-v2.flow';
import type { FlowLine, PoFlowContext } from './purchase-order-v2.state';

const user = { id: 'u1', companyId: 'c1', shopId: 'w-1', permissions: ['purchase_order:create'] };
const lists = { suppliers: [{ id: 'sup-1', name: 'Anand Foods' }, { id: 'sup-2', name: 'Ravi Traders' }], warehouses: [{ id: 'w-1', name: 'Main warehouse' }] };
const today = new Date().toISOString().slice(0, 10);

const sessionRow = (context: unknown, over: Record<string, unknown> = {}) => ({ id: 's1', flowKey: PURCHASE_ORDER_V2_FLOW, userChannelLinkId: 'link1', context, ...over });
const rice = { id: 'p-1', productCode: 'RICE25', description: 'Rice 25 kg bag', uom: 'BAG', purchasePrice: 1250, hsnCode: null, gstRate: 5, taxPreference: 'TAXABLE' };

function build(opts: { context?: unknown; session?: Record<string, unknown> | null; allowed?: boolean; product?: unknown } = {}) {
  const sessions = {
    peek: jest.fn(async () => (opts.session === null ? { ok: false, reason: 'unknown' } : { ok: true, session: sessionRow(opts.context ?? null, opts.session ?? {}) })),
    saveContext: jest.fn().mockResolvedValue(true),
  };
  const prisma = {
    userChannelLink: { findUnique: jest.fn().mockResolvedValue({ id: 'link1', phoneNumber: '919800000001' }) },
    product: {
      findMany: jest.fn().mockResolvedValue([{ id: 'p-1', productCode: 'RICE25', description: 'Rice 25 kg bag' }, { id: 'p-2', productCode: 'DAL2', description: 'Toor dal 1 kg' }]),
      findFirst: jest.fn().mockResolvedValue(opts.product === undefined ? rice : opts.product),
    },
    supplier: { findFirst: jest.fn().mockResolvedValue({ supplierName: 'Anand Foods' }) },
    shop: { findFirst: jest.fn().mockResolvedValue({ shopName: 'Main warehouse' }) },
    productPlant: { findMany: jest.fn().mockResolvedValue([]) },
    hsnCode: { findMany: jest.fn().mockResolvedValue([]) },
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const form = { mayCreate: jest.fn().mockResolvedValue(opts.allowed ?? true), loadLists: jest.fn().mockResolvedValue(lists) };
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
  const endpoint = { register: jest.fn() };
  const products = { stockByProduct: jest.fn().mockResolvedValue(new Map<string, number>()) };
  const handler = new PurchaseOrderFlowEndpoint(prisma as never, sessions as never, form as never, links as never, endpoint as never, products as never);
  return { handler, sessions, prisma, form, links, endpoint, products };
}

const offered = { suppliers: ['sup-1', 'sup-2'], warehouses: ['w-1'], products: ['p-1', 'p-2'] };
const order = { supplier: { kind: 'listed' as const, id: 'sup-1' }, warehouseId: 'w-1', poDate: today, paymentTerms: 'Net 30', remarks: '' };
const inItems = (lines: FlowLine[] = []): PoFlowContext => ({ offered, order, lines });
const line = (over: Partial<FlowLine> = {}): FlowLine => ({ productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'BAG', quantity: 50, rate: 1250, taxPercent: 5, ...over });
const request = (data: Record<string, unknown>) => ({ action: 'data_exchange', flow_token: 'tok', data });

describe('the live purchase order form: opening and the order screen', () => {
  it('registers itself with the endpoint, and serves only its own forms', async () => {
    const { handler, endpoint } = build();
    handler.onModuleInit();
    expect(endpoint.register).toHaveBeenCalledWith(handler);
    expect(await handler.serves('tok')).toBe(true);
    expect(await build({ session: { flowKey: 'add_product' } }).handler.serves('tok')).toBe(false);
    expect(await build({ session: null }).handler.serves('tok')).toBe(false);
  });

  it('opens on the order screen with this person’s suppliers (and a way to type one), their warehouse chosen, and remembers what it offered', async () => {
    const { handler, sessions } = build();
    const res = await handler.handle({ action: 'INIT', flow_token: 'tok' });
    expect(res.screen).toBe(ORDER_SCREEN);
    expect((res.data.suppliers as Array<{ id: string }>).map((s) => s.id)).toEqual(['sup-1', 'sup-2', '__other__']);
    // The starting values travel in `init_values`, as for every published form, so a required field opens without a red warning.
    expect(res.data.init_values).toEqual({ warehouse: 'w-1', po_date: today, payment_terms: 'Net 30' });
    expect(res.data).not.toHaveProperty('init_warehouse');
    expect(sessions.saveContext).toHaveBeenCalledWith('s1', { offered: { suppliers: ['sup-1', 'sup-2'], warehouses: ['w-1'], products: [] }, lines: [] });
  });

  it('refuses a form that is not open, not its own, or whose person may not make purchase orders', async () => {
    expect(await build({ session: null }).handler.handle({ action: 'INIT', flow_token: 'tok' })).toEqual({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });
    expect(await build({ session: { flowKey: 'sales_order' } }).handler.handle({ action: 'INIT', flow_token: 'tok' })).toEqual({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });
    const denied = await build({ allowed: false }).handler.handle({ action: 'INIT', flow_token: 'tok' });
    expect(denied).toEqual({ data: { error_message: 'Your account may not create purchase orders.' } });
    expect(await build().handler.handle({ action: 'data_exchange', flow_token: 'tok', data: { step: 'something-else' } })).toEqual({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });
  });

  it('goes on to the items screen with the warehouse’s products once the order details are right', async () => {
    const { handler, sessions } = build({ context: { offered: { ...offered, products: [] }, lines: [] } });
    const res = await handler.handle(request({ step: 'order', supplier: 'sup-1', supplier_name: '', warehouse: 'w-1', po_date: today, payment_terms: 'Net 45', remarks: 'Urgent' }));
    expect(res.screen).toBe(ITEMS_SCREEN);
    expect((res.data.products as Array<{ id: string }>).map((p) => p.id)).toEqual(['p-1', 'p-2']);
    expect(res.data.summary).toBe('No items yet.');
    const saved = sessions.saveContext.mock.calls.at(-1)![1] as PoFlowContext;
    expect(saved.order).toMatchObject({ supplier: { kind: 'listed', id: 'sup-1' }, paymentTerms: 'Net 45', remarks: 'Urgent' });
    expect(saved.offered.products).toEqual(['p-1', 'p-2']);
  });

  it('shows the order screen again, with what was typed and the reason, when something is wrong or not offered', async () => {
    const { handler, sessions } = build({ context: { offered, lines: [] } });
    const res = await handler.handle(request({ step: 'order', supplier: 'sup-evil', warehouse: 'w-1', po_date: today, payment_terms: 'Net 30', remarks: 'keep me' }));
    expect(res.screen).toBe(ORDER_SCREEN);
    expect(res.data.error_message).toBe('Choose the supplier from the list.');
    expect((res.data.init_values as Record<string, string>).remarks).toBe('keep me');
    expect(sessions.saveContext).not.toHaveBeenCalled();
  });
});

describe('the live purchase order form: products running low come first', () => {
  const orderStep = { step: 'order', supplier: 'sup-1', supplier_name: '', warehouse: 'w-1', po_date: today, payment_terms: 'Net 30', remarks: '' };
  const rows = (...ids: string[]) => ids.map((id) => ({ id, productCode: id.toUpperCase(), description: `Product ${id}` }));

  it('lists the products below their minimum first, the most short first, then the rest by code, and says so', async () => {
    const { handler, prisma, products } = build({ context: { offered, lines: [] } });
    prisma.productPlant.findMany.mockResolvedValueOnce([{ productId: 'p-2', minStockLevel: 10 }, { productId: 'p-3', minStockLevel: 10 }, { productId: 'p-1', minStockLevel: 5 }]);
    // p-2 is 8 short, p-3 is 2 short, p-1 is above its minimum.
    products.stockByProduct.mockResolvedValueOnce(new Map([['p-2', 2], ['p-3', 8], ['p-1', 9]]));
    prisma.product.findMany.mockResolvedValueOnce(rows('p-3', 'p-2')).mockResolvedValueOnce(rows('p-1', 'p-4'));
    const res = await handler.handle(request(orderStep));
    expect((res.data.products as Array<{ id: string }>).map((p) => p.id)).toEqual(['p-2', 'p-3', 'p-1', 'p-4']);
    expect(res.data.summary).toContain('2 products are below the minimum stock here. They are listed first.');
    // The rest are asked for without the low ones, up to what the dropdown holds.
    expect(prisma.product.findMany.mock.calls[1]![0]).toMatchObject({ where: { id: { notIn: ['p-2', 'p-3'] } }, take: 197 });
    expect(products.stockByProduct).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), ['p-2', 'p-3', 'p-1'], 'w-1');
  });

  it('says nothing and lists by code when nothing is running low', async () => {
    const { handler } = build({ context: { offered, lines: [] } });
    const res = await handler.handle(request(orderStep));
    expect(res.data.summary).toBe('No items yet.');
  });

  it('shows at most 60 low products and ignores a product whose row is gone', async () => {
    const { handler, prisma, products } = build({ context: { offered, lines: [] } });
    const plants = Array.from({ length: 70 }, (_, i) => ({ productId: `low-${i}`, minStockLevel: 100 }));
    prisma.productPlant.findMany.mockResolvedValueOnce(plants);
    products.stockByProduct.mockResolvedValueOnce(new Map(plants.map((p, i) => [p.productId, i])));
    prisma.product.findMany.mockResolvedValueOnce(rows(...plants.slice(0, 5).map((p) => p.productId))).mockResolvedValueOnce([]);
    const res = await handler.handle(request(orderStep));
    expect((prisma.product.findMany.mock.calls[0]![0].where.id.in as string[]).length).toBe(60);
    expect((res.data.products as unknown[]).length).toBe(5);
  });
});

describe('the live purchase order form: the items screen', () => {
  const add = { step: 'items', n: '1', product: 'p-1', quantity: '50', rate: '', search: '', next: 'add' };

  it('adds an item at the product’s usual price with its GST, goes on to the NEXT item screen, and shows the order so far', async () => {
    const { handler, sessions } = build({ context: inItems() });
    const res = await handler.handle(request(add));
    expect(res.screen).toBe('ITEMS_2');
    expect(res.data.summary).toContain('Added RICE25 Rice 25 kg bag.');
    expect(res.data.summary).toContain('50 BAG × ₹1,250');
    expect((sessions.saveContext.mock.calls.at(-1)![1] as PoFlowContext).lines).toEqual([line()]);
  });

  it('uses a typed rate, and puts no GST on a non-taxable product', async () => {
    const taxFree = build({ context: inItems(), product: { ...rice, taxPreference: 'NON_TAXABLE' } });
    await taxFree.handler.handle(request({ ...add, rate: '1,300' }));
    expect((taxFree.sessions.saveContext.mock.calls.at(-1)![1] as PoFlowContext).lines[0]).toMatchObject({ rate: 1300, taxPercent: 0 });
  });

  it('adds the same product again to the same line, not a second one', async () => {
    const { handler, sessions } = build({ context: inItems([line({ quantity: 10 })]) });
    await handler.handle(request({ ...add, quantity: '5' }));
    expect((sessions.saveContext.mock.calls.at(-1)![1] as PoFlowContext).lines).toEqual([line({ quantity: 15 })]);
    expect(addLine([line()], line({ rate: 1300 }))).toHaveLength(2);
  });

  it('refuses a product that was not offered, or that this warehouse does not stock, and adds nothing', async () => {
    const notOffered = build({ context: inItems() });
    const res = await notOffered.handler.handle(request({ ...add, product: 'p-evil' }));
    expect(res.data.error_message).toContain('not in the list');
    expect(notOffered.prisma.product.findFirst).not.toHaveBeenCalled();
    const gone = build({ context: inItems(), product: null });
    const goneRes = await gone.handler.handle(request({ ...add, n: '2' }));
    expect(goneRes.screen).toBe('ITEMS_2');
    expect(goneRes.data.error_message).toContain('not available for this warehouse');
    expect(gone.sessions.saveContext.mock.calls.every(([, c]) => (c as PoFlowContext).lines.length === 0)).toBe(true);
  });

  it('asks for the rate when a product has no usual price', async () => {
    const { handler } = build({ context: inItems(), product: { ...rice, purchasePrice: 0 } });
    expect((await handler.handle(request(add))).data.error_message).toBe('RICE25 has no usual price. Type the rate.');
  });

  it('finds a typed code or name in this warehouse: one match is taken, none or many are said on the same screen', async () => {
    const one = build({ context: inItems() });
    one.prisma.product.findMany.mockResolvedValueOnce([{ id: 'p-1', productCode: 'RICE25', description: 'Rice 25 kg bag' }]);
    const res = await one.handler.handle(request({ ...add, product: '', search: 'rice' }));
    expect(res.screen).toBe('ITEMS_2');
    expect(one.prisma.product.findMany.mock.calls[0]![0]).toMatchObject({ where: { companyId: 'c1', isActive: true, plants: { some: { shopId: 'w-1' } } }, take: 6 });
    expect(one.prisma.product.findFirst.mock.calls[0]![0]).toMatchObject({ where: { id: 'p-1' } });

    const none = build({ context: inItems() });
    none.prisma.product.findMany.mockResolvedValueOnce([]);
    const missing = await none.handler.handle(request({ ...add, n: '3', product: '', search: 'zzz' }));
    expect(missing.screen).toBe('ITEMS_3');
    expect(missing.data.error_message).toContain('No product matches “zzz”');

    const many = build({ context: inItems() });
    many.prisma.product.findMany.mockResolvedValueOnce([{ id: 'a', productCode: 'RICE1', description: 'Rice small' }, { id: 'b', productCode: 'RICE2', description: 'Rice big' }]);
    const several = await many.handler.handle(request({ ...add, product: '', search: 'rice' }));
    expect(several.data.error_message).toContain('2 products match “rice”');
    expect(many.prisma.product.findFirst).not.toHaveBeenCalled();
  });

  it('never answers an add with the screen it was asked on, and every answer is a screen the routing model allows from there', async () => {
    const routes = PURCHASE_ORDER_V2_FLOW_JSON.routing_model as Record<string, string[]>;
    let lines: FlowLine[] = [];
    for (let n = 1; n <= MAX_ITEM_SCREENS; n++) {
      const here = itemsScreenId(n);
      const { handler, sessions } = build({ context: inItems(lines) });
      const next = n < MAX_ITEM_SCREENS ? 'add' : 'review';
      const res = await handler.handle({ action: 'data_exchange', screen: here, flow_token: 'tok', data: { ...add, n: String(n), product: 'p-1', quantity: '1', next } });
      expect(res.data.error_message).toBeUndefined();
      expect(res.screen).not.toBe(here);
      expect(routes[here]).toContain(res.screen);
      lines = (sessions.saveContext.mock.calls.at(-1)![1] as PoFlowContext).lines;
    }
  });

  it('will not go to the review with nothing on the order', async () => {
    const { handler } = build({ context: inItems() });
    const res = await handler.handle(request({ step: 'items', n: '1', next: 'review' }));
    expect(res.screen).toBe(ITEMS_SCREEN);
    expect(res.data.error_message).toBe('Add at least one item first.');
  });

  it('shows the review with the server’s totals (MRP pricing is on by default)', async () => {
    const { handler } = build({ context: inItems([line({ quantity: 1, rate: 118, taxPercent: 18 })]) });
    const res = await handler.handle(request({ step: 'items', next: 'review' }));
    expect(res.screen).toBe(REVIEW_SCREEN);
    const text = res.data.review as string;
    expect(text).toContain('Supplier: Anand Foods');
    expect(text).toContain('Warehouse: Main warehouse');
    expect(text).toContain('Subtotal (excl. GST): ₹100');
    expect(text).toContain('Total: ₹118');
  });

  it('adds a typed item and then reviews, in one step', async () => {
    const { handler } = build({ context: inItems() });
    const res = await handler.handle(request({ ...add, next: 'review' }));
    expect(res.screen).toBe(REVIEW_SCREEN);
    expect(res.data.review).toContain('RICE25 Rice 25 kg bag');
  });

  it('stops an order at as many lines as there are item screens', async () => {
    const full = Array.from({ length: MAX_ITEM_SCREENS }, (_, i) => line({ productId: `p-${i}`, label: `P${i}` }));
    const { handler } = build({ context: inItems(full) });
    expect((await handler.handle(request(add))).data.error_message).toContain(`at most ${MAX_ITEM_SCREENS} items`);
  });

  it('with no order yet (a form restarted mid-way) begins again at the order screen', async () => {
    const { handler } = build({ context: { offered, lines: [] } });
    expect((await handler.handle(request(add))).screen).toBe(ORDER_SCREEN);
  });
});

describe('what is read back from the session', () => {
  it('survives a missing, odd or half-written context', () => {
    expect(readContext(null)).toEqual({ offered: { suppliers: [], warehouses: [], products: [] }, lines: [] });
    expect(readContext('x')).toEqual(readContext(null));
    expect(readContext({ offered: { suppliers: ['a', 5], products: 'no' }, lines: ['x', null, { productId: 'p' }] })).toMatchObject({ offered: { suppliers: ['a'], products: [] }, lines: [{ productId: 'p' }] });
  });

  it('builds the screens’ data with everything the Flow declares', () => {
    expect(Object.keys(orderData(lists, {})).sort()).toEqual(['init_payment_terms', 'init_po_date', 'init_remarks', 'init_supplier', 'init_supplier_name', 'init_warehouse', 'payment_terms_options', 'suppliers', 'warehouses']);
    expect(Object.keys(itemsData([], 'x')).sort()).toEqual(['init_next', 'init_product', 'init_quantity', 'init_rate', 'init_search', 'next_actions', 'products', 'summary']);
  });
});
