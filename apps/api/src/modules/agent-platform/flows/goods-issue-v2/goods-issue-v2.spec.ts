import { FLOW_UNAVAILABLE_MESSAGE } from '../endpoint/flow-endpoint.service';
import { checkFlowJson } from '../flow-json-limits';
import { GOODS_ISSUE_TYPES, usageReason } from '../../ai/tools/write/goods-issue-usage';
import { GoodsIssueFlowEndpoint, readContext } from './goods-issue-v2.endpoint';
import { GOODS_ISSUE_V2_FLOW, GOODS_ISSUE_V2_FLOW_JSON, ISSUE_FIELDS, ISSUE_SCREEN, ITEMS_FIELDS, ITEMS_SCREEN, REVIEW_SCREEN } from './goods-issue-v2.flow';
import { addLine, itemsSummary, MAX_LINES, readIssueStep, readItemsStep, reviewText, type GiFlowContext, type GiLine } from './goods-issue-v2.state';

type Json = Record<string, unknown>;
const offered = { warehouses: ['w-1'], products: ['p-1', 'p-2'] };
const now = new Date('2026-12-18T16:45:00Z');

describe('the live goods issue form (Flow JSON)', () => {
  it('is within Meta’s documented limits, forward-only, and every routed screen exists', () => {
    expect(checkFlowJson(GOODS_ISSUE_V2_FLOW_JSON)).toEqual([]);
    expect(GOODS_ISSUE_V2_FLOW_JSON.data_api_version).toBe('3.0');
    expect(GOODS_ISSUE_V2_FLOW_JSON.routing_model).toEqual({ ISSUE: ['ITEMS'], ITEMS: ['REVIEW'], REVIEW: [] });
    const ids = (GOODS_ISSUE_V2_FLOW_JSON.screens as Json[]).map((s) => s.id as string);
    for (const [from, to] of Object.entries(GOODS_ISSUE_V2_FLOW_JSON.routing_model)) for (const next of to) expect([ids.includes(from), ids.includes(next), next === from]).toEqual([true, true, false]);
  });

  it('offers the web’s issue types, Usage first (the everyday one)', () => {
    expect(GOODS_ISSUE_TYPES[0]).toBe('Usage');
    expect([...GOODS_ISSUE_TYPES]).toEqual(['Usage', 'Sales Order', 'Production', 'Maintenance', 'Transfer', 'Damage', 'Others']);
  });

  it('sends each screen’s fields to the endpoint by name, with the step that says which screen it was', () => {
    const footer = (id: string) => ((GOODS_ISSUE_V2_FLOW_JSON.screens as Json[]).find((s) => s.id === id)!.layout as { children: Json[] }).children.at(-1)!['on-click-action'] as Json;
    expect(Object.keys((footer(ISSUE_SCREEN).payload as Json))).toEqual(['step', ...ISSUE_FIELDS]);
    expect(Object.keys((footer(ITEMS_SCREEN).payload as Json))).toEqual(['step', ...ITEMS_FIELDS]);
    expect(footer(ISSUE_SCREEN).name).toBe('data_exchange');
    expect(footer(REVIEW_SCREEN).name).toBe('complete');
  });
});

describe('the issue screen’s answer', () => {
  const form = (over: Json = {}) => ({ warehouse: 'w-1', issue_type: 'Usage', reason: '', ...over });

  it('fills Usage’s reason itself, with the date and time in India', () => {
    expect(usageReason(now)).toBe('Usage of the stock on 18/12/2026 and 10:15 PM');
    expect(readIssueStep(form(), offered, now)).toEqual({ ok: true, value: { warehouseId: 'w-1', issueType: 'Usage', reason: 'Usage of the stock on 18/12/2026 and 10:15 PM' } });
  });

  it('keeps a reason that was typed, and a note on a type that needs none', () => {
    expect(readIssueStep(form({ reason: 'Kitchen, lunch' }), offered, now)).toMatchObject({ ok: true, value: { reason: 'Kitchen, lunch' } });
    expect(readIssueStep(form({ issue_type: 'Damage', reason: 'Dropped' }), offered, now)).toMatchObject({ ok: true, value: { issueType: 'Damage', reason: 'Dropped' } });
    expect(readIssueStep(form({ issue_type: 'Production' }), offered, now)).toMatchObject({ ok: true, value: { issueType: 'Production', reason: '' } });
  });

  it('makes Others say why, and refuses a store or a type that was not offered', () => {
    expect(readIssueStep(form({ issue_type: 'Others' }), offered, now)).toEqual({ ok: false, problem: 'Others needs a reason: say why the stock is being issued.' });
    expect(readIssueStep(form({ warehouse: 'w-9' }), offered, now)).toEqual({ ok: false, problem: 'Choose the store from the list.' });
    expect(readIssueStep(form({ issue_type: 'Gift' }), offered, now)).toEqual({ ok: false, problem: 'Choose the issue type from the list.' });
    expect(readIssueStep(form({ reason: 'x'.repeat(201) }), offered, now)).toMatchObject({ ok: false });
  });
});

describe('the items screen’s answer', () => {
  const form = (over: Json = {}) => ({ product: 'p-1', quantity: '5', search: '', next: 'add', ...over });

  it('reads a product and a quantity, for "add another" and for "review"', () => {
    expect(readItemsStep(form(), offered.products)).toEqual({ ok: true, value: { action: 'add', item: { productId: 'p-1', quantity: 5 } } });
    expect(readItemsStep(form({ next: 'review', quantity: '2.5' }), offered.products)).toEqual({ ok: true, value: { action: 'review', item: { productId: 'p-1', quantity: 2.5 } } });
    expect(readItemsStep(form({ next: 'review', product: '', quantity: '' }), offered.products)).toEqual({ ok: true, value: { action: 'review', item: null } });
    expect(readItemsStep(form({ next: 'search', search: ' dal ' }), offered.products)).toEqual({ ok: true, value: { action: 'search', term: 'dal' } });
  });

  it('refuses a product that was not offered, a missing or bad quantity, and a missing choice', () => {
    expect(readItemsStep(form({ product: 'p-evil' }), offered.products)).toMatchObject({ ok: false });
    expect(readItemsStep(form({ product: '' }), offered.products)).toEqual({ ok: false, problem: 'Choose the product.' });
    for (const quantity of ['', '0', '-3', '1e5', 'abc', '1.2345']) expect(readItemsStep(form({ quantity }), offered.products)).toMatchObject({ ok: false });
    expect(readItemsStep(form({ next: 'later' }), offered.products)).toEqual({ ok: false, problem: 'Choose what to do next.' });
    expect(readItemsStep(form({ next: 'search', search: '' }), offered.products)).toMatchObject({ ok: false });
  });

  it('adds the same product to its line, and says what is on the issue', () => {
    const rice: GiLine = { productId: 'p-1', label: 'RICE25 Rice', uom: 'KG', quantity: 5 };
    const lines = addLine(addLine([], rice), { ...rice, quantity: 2.5 });
    expect(lines).toEqual([{ ...rice, quantity: 7.5 }]);
    expect(itemsSummary([])).toBe('No items yet.');
    expect(itemsSummary(lines, 'Added RICE25.')).toBe('Added RICE25.\n\nOn the issue (1 item):\n1. RICE25 Rice · 7.5 KG');
    expect(reviewText({ issue: { warehouseId: 'w-1', issueType: 'Damage', reason: 'Dropped' }, warehouseName: 'Main store', lines })).toBe(
      'Store: Main store\nIssue type: Damage\nReason: Dropped\n\n1. RICE25 Rice · 7.5 KG\n\nApproving the draft in the chat posts the issue and lowers the stock.',
    );
  });
});

describe('the live goods issue endpoint', () => {
  const user = { id: 'u1', companyId: 'c1', shopId: 'w-1', permissions: ['goods_issue:create'] };
  const rice = { id: 'p-1', productCode: 'RICE25', description: 'Rice 25 kg bag', uom: 'KG', isSerialised: false };
  const sessionRow = (context: unknown, over: Json = {}) => ({ id: 's1', flowKey: GOODS_ISSUE_V2_FLOW, userChannelLinkId: 'link1', context, ...over });

  function build(opts: { context?: unknown; session?: Json | null; allowed?: boolean; product?: unknown; onHand?: number } = {}) {
    const sessions = {
      peek: jest.fn(async () => (opts.session === null ? { ok: false, reason: 'unknown' } : { ok: true, session: sessionRow(opts.context ?? null, opts.session ?? {}) })),
      saveContext: jest.fn().mockResolvedValue(true),
    };
    const prisma = {
      userChannelLink: { findUnique: jest.fn().mockResolvedValue({ id: 'link1' }) },
      product: {
        findMany: jest.fn().mockResolvedValue([{ id: 'p-1', productCode: 'RICE25', description: 'Rice 25 kg bag' }, { id: 'p-2', productCode: 'DAL2', description: 'Toor dal 1 kg' }]),
        findFirst: jest.fn().mockResolvedValue(opts.product === undefined ? rice : opts.product),
      },
      shop: { findFirst: jest.fn().mockResolvedValue({ shopName: 'Main store' }) },
    };
    const form = { mayCreate: jest.fn().mockResolvedValue(opts.allowed ?? true), loadWarehouses: jest.fn().mockResolvedValue([{ id: 'w-1', name: 'Main store' }]) };
    const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
    const endpoint = { register: jest.fn() };
    const products = { stockByProduct: jest.fn().mockResolvedValue(new Map([['p-1', opts.onHand ?? 12]])) };
    const handler = new GoodsIssueFlowEndpoint(prisma as never, sessions as never, form as never, links as never, endpoint as never, products as never);
    return { handler, sessions, prisma, form, endpoint, products };
  }
  const issue = { warehouseId: 'w-1', issueType: 'Usage', reason: 'Usage of the stock on 18/12/2026 and 10:15 PM' };
  const inItems = (lines: GiLine[] = []): GiFlowContext => ({ offered, issue, lines });
  const request = (data: Json) => ({ action: 'data_exchange', flow_token: 'tok', data });

  it('registers itself, serves only its own forms, and refuses a person who may not issue stock', async () => {
    const { handler, endpoint } = build();
    handler.onModuleInit();
    expect(endpoint.register).toHaveBeenCalledWith(handler);
    expect(await handler.serves('tok')).toBe(true);
    expect(await build({ session: { flowKey: 'purchase_order_v2' } }).handler.serves('tok')).toBe(false);
    expect(await build({ session: null }).handler.handle({ action: 'INIT', flow_token: 'tok' })).toEqual({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });
    expect(await build({ allowed: false }).handler.handle({ action: 'INIT', flow_token: 'tok' })).toEqual({ data: { error_message: 'Your account may not issue stock.' } });
  });

  it('opens on the issue screen with this person’s stores, their own chosen, Usage chosen, and remembers what it offered', async () => {
    const { handler, sessions } = build();
    const res = await handler.handle({ action: 'INIT', flow_token: 'tok' });
    expect(res.screen).toBe(ISSUE_SCREEN);
    expect(res.data.init_values).toEqual({ warehouse: 'w-1', issue_type: 'Usage' });
    expect((res.data.issue_types as Array<{ id: string }>).map((t) => t.id)).toEqual([...GOODS_ISSUE_TYPES]);
    expect(sessions.saveContext).toHaveBeenCalledWith('s1', { offered: { warehouses: ['w-1'], products: [] }, lines: [] });
  });

  it('goes on to the items screen once the issue is right, and shows the issue again with the reason when it is not', async () => {
    const ok = build({ context: { offered: { warehouses: ['w-1'], products: [] }, lines: [] } });
    const next = await ok.handler.handle(request({ step: 'issue', warehouse: 'w-1', issue_type: 'Damage', reason: 'Dropped' }));
    expect(next.screen).toBe(ITEMS_SCREEN);
    expect(ok.sessions.saveContext.mock.calls.at(-1)![1]).toMatchObject({ issue: { warehouseId: 'w-1', issueType: 'Damage', reason: 'Dropped' }, offered: { products: ['p-1', 'p-2'] } });

    const bad = build({ context: { offered, lines: [] } });
    const again = await bad.handler.handle(request({ step: 'issue', warehouse: 'w-1', issue_type: 'Others', reason: '' }));
    expect(again.screen).toBe(ISSUE_SCREEN);
    expect(again.data.error_message).toBe('Others needs a reason: say why the stock is being issued.');
    expect(bad.sessions.saveContext).not.toHaveBeenCalled();
  });

  it('adds an item in the product’s own unit, says what is on hand, and shows the items screen again for the next one', async () => {
    const { handler, sessions, prisma } = build({ context: inItems() });
    const res = await handler.handle(request({ step: 'items', product: 'p-1', quantity: '5', next: 'add' }));
    expect(res.screen).toBe(ITEMS_SCREEN);
    expect(res.data.summary).toBe('Added RICE25 Rice 25 kg bag. 12 KG on hand here.\n\nOn the issue (1 item):\n1. RICE25 Rice 25 kg bag · 5 KG');
    expect(sessions.saveContext.mock.calls.at(-1)![1]).toMatchObject({ lines: [{ productId: 'p-1', quantity: 5, uom: 'KG' }] });
    // The product is read again for this company and store, not trusted from the phone.
    expect(prisma.product.findFirst.mock.calls[0]![0]).toMatchObject({ where: { id: 'p-1', companyId: 'c1', isActive: true, plants: { some: { shopId: 'w-1' } } } });
  });

  it('warns, without blocking, when the quantity is more than is on hand (posting checks again)', async () => {
    const { handler } = build({ context: inItems(), onHand: 3 });
    const res = await handler.handle(request({ step: 'items', product: 'p-1', quantity: '5', next: 'add' }));
    expect(res.screen).toBe(ITEMS_SCREEN);
    expect(res.data.summary).toContain('⚠️ Only 3 KG on hand here.');
  });

  it('turns away a product that is gone, one tracked by serial number, and a full issue', async () => {
    const gone = await build({ context: inItems(), product: null }).handler.handle(request({ step: 'items', product: 'p-1', quantity: '1', next: 'add' }));
    expect(gone.data.error_message).toBe('That product is not available for this store. Search for it, or choose another.');
    const serial = await build({ context: inItems(), product: { ...rice, isSerialised: true } }).handler.handle(request({ step: 'items', product: 'p-1', quantity: '1', next: 'add' }));
    expect(serial.data.error_message).toContain('serial number');
    const full: GiLine[] = Array.from({ length: MAX_LINES }, (_, i) => ({ productId: `x-${i}`, label: `X${i}`, uom: 'KG', quantity: 1 }));
    const over = await build({ context: inItems(full) }).handler.handle(request({ step: 'items', product: 'p-1', quantity: '1', next: 'add' }));
    expect(over.data.error_message).toContain(`at most ${MAX_LINES} items`);
  });

  it('goes on to the review with the lines, and will not review an empty issue', async () => {
    const line: GiLine = { productId: 'p-1', label: 'RICE25 Rice', uom: 'KG', quantity: 5 };
    const done = await build({ context: inItems([line]) }).handler.handle(request({ step: 'items', product: '', quantity: '', next: 'review' }));
    expect(done.screen).toBe(REVIEW_SCREEN);
    expect(done.data.review).toContain('Store: Main store');
    expect(done.data.review).toContain('1. RICE25 Rice · 5 KG');
    const none = await build({ context: inItems() }).handler.handle(request({ step: 'items', product: '', quantity: '', next: 'review' }));
    expect(none.screen).toBe(ITEMS_SCREEN);
    expect(none.data.error_message).toBe('Add at least one item first.');
  });

  it('narrows the product list for a search, and says when nothing matches', async () => {
    const { handler, prisma, sessions } = build({ context: inItems() });
    prisma.product.findMany.mockResolvedValueOnce([{ id: 'p-2', productCode: 'DAL2', description: 'Toor dal 1 kg' }]);
    const res = await handler.handle(request({ step: 'items', search: 'dal', next: 'search' }));
    expect((res.data.products as Array<{ id: string }>).map((p) => p.id)).toEqual(['p-2']);
    expect(sessions.saveContext.mock.calls.at(-1)![1]).toMatchObject({ offered: { products: ['p-2'] } });
    prisma.product.findMany.mockResolvedValueOnce([]);
    const none = await handler.handle(request({ step: 'items', search: 'zzz', next: 'search' }));
    expect(none.data.summary).toContain('No product matches “zzz”');
  });

  it('reads a saved context back safely', () => {
    expect(readContext(null)).toEqual({ offered: { warehouses: [], products: [] }, lines: [] });
    expect(readContext({ offered: { warehouses: ['w-1', 5], products: 'x' }, lines: [{ productId: 'p-1' }, null, 'junk'] })).toEqual({ offered: { warehouses: ['w-1'], products: [] }, lines: [{ productId: 'p-1' }] });
  });
});
