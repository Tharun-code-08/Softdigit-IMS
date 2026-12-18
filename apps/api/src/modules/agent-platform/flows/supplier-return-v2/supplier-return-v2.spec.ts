import { FLOW_UNAVAILABLE_MESSAGE } from '../endpoint/flow-endpoint.service';
import { checkFlowJson } from '../flow-json-limits';
import { readContext, SupplierReturnFlowEndpoint } from './supplier-return-v2.endpoint';
import {
  LINES_FIELDS,
  LINES_SCREEN,
  RECEIPT_FIELDS,
  RECEIPT_SCREEN,
  RETURN_REASONS,
  REVIEW_SCREEN,
  SUPPLIER_RETURN_V2_FLOW,
  SUPPLIER_RETURN_V2_FLOW_JSON,
} from './supplier-return-v2.flow';
import { itemsRouting, itemsScreenId, MAX_ITEM_SCREENS } from '../item-chain';
import { addLine, linesSummary, MAX_LINES, readLinesStep, readReceiptStep, reviewText, type ReturnFlowContext, type ReturnLine } from './supplier-return-v2.state';

type Json = Record<string, unknown>;
const offered = { receipts: ['gr-1', 'gr-2'], lines: ['gi-1', 'gi-2'] };

describe('the live supplier return form (Flow JSON)', () => {
  it('is within Meta’s documented limits, forward-only, and every routed screen exists', () => {
    expect(checkFlowJson(SUPPLIER_RETURN_V2_FLOW_JSON)).toEqual([]);
    expect(SUPPLIER_RETURN_V2_FLOW_JSON.data_api_version).toBe('3.0');
    expect(SUPPLIER_RETURN_V2_FLOW_JSON.routing_model).toEqual({ RECEIPT: ['ITEMS'], ...itemsRouting('REVIEW'), REVIEW: [] });
    const ids = (SUPPLIER_RETURN_V2_FLOW_JSON.screens as Json[]).map((s) => s.id as string);
    for (const [from, to] of Object.entries(SUPPLIER_RETURN_V2_FLOW_JSON.routing_model)) {
      expect(to.length).toBeLessThanOrEqual(10);
      // Every route goes to a screen that exists and comes later: no route to the screen itself, and no loop.
      for (const next of to) expect([ids.includes(from), ids.includes(next), ids.indexOf(next) > ids.indexOf(from)]).toEqual([true, true, true]);
    }
  });

  it('has a chain of item screens, so that adding an item is going on to the next screen', () => {
    const ids = (SUPPLIER_RETURN_V2_FLOW_JSON.screens as Json[]).map((s) => s.id as string);
    expect(ids).toEqual(['RECEIPT', ...Array.from({ length: MAX_ITEM_SCREENS }, (_, i) => itemsScreenId(i + 1)), 'REVIEW']);
    const routes = SUPPLIER_RETURN_V2_FLOW_JSON.routing_model as Record<string, string[]>;
    expect(routes.ITEMS).toEqual(['ITEMS_2', 'REVIEW']);
    expect(routes[itemsScreenId(MAX_ITEM_SCREENS)]).toEqual(['REVIEW']);
  });

  it('offers the web’s four reasons, with the API’s codes', () => {
    expect(RETURN_REASONS.map((r) => [r.id, r.title])).toEqual([['DAMAGED', 'Damaged'], ['WRONG_ITEM', 'Wrong item'], ['EXPIRED', 'Expired'], ['EXCESS', 'Excess']]);
  });

  it('sends each screen’s fields to the endpoint by name, with the step that says which screen it was', () => {
    const footer = (id: string) => ((SUPPLIER_RETURN_V2_FLOW_JSON.screens as Json[]).find((s) => s.id === id)!.layout as { children: Json[] }).children.at(-1)!['on-click-action'] as Json;
    expect(Object.keys(footer(RECEIPT_SCREEN).payload as Json)).toEqual(['step', ...RECEIPT_FIELDS]);
    expect(Object.keys(footer(LINES_SCREEN).payload as Json)).toEqual(['step', 'n', ...LINES_FIELDS]);
    for (let n = 1; n <= MAX_ITEM_SCREENS; n++) expect(footer(itemsScreenId(n)).payload).toMatchObject({ step: 'lines', n: String(n) });
    expect(footer(REVIEW_SCREEN).name).toBe('complete');
  });
});

describe('the receipt and lines steps', () => {
  it('reads the receipt, the reason and a remark, and refuses what was not offered', () => {
    const form = (over: Json = {}) => ({ receipt: 'gr-1', reason: 'DAMAGED', remarks: ' broken seal ', ...over });
    expect(readReceiptStep(form(), offered)).toEqual({ ok: true, value: { receiptId: 'gr-1', reason: 'DAMAGED', remarks: 'broken seal' } });
    expect(readReceiptStep(form({ receipt: 'gr-9' }), offered)).toEqual({ ok: false, problem: 'Choose the goods receipt from the list.' });
    expect(readReceiptStep(form({ reason: '' }), offered)).toEqual({ ok: false, problem: 'Choose why the goods are going back.' });
    expect(readReceiptStep(form({ reason: 'DISLIKED' }), offered)).toMatchObject({ ok: false });
    expect(readReceiptStep(form({ remarks: 'x'.repeat(121) }), offered)).toMatchObject({ ok: false });
  });

  it('reads a line and a quantity, "review" without one, and refuses a line that was not on the receipt', () => {
    const form = (over: Json = {}) => ({ line: 'gi-1', quantity: '3', next: 'add', ...over });
    expect(readLinesStep(form(), offered.lines)).toEqual({ ok: true, value: { action: 'add', item: { grItemId: 'gi-1', quantity: 3 } } });
    expect(readLinesStep(form({ next: 'review', line: '', quantity: '' }), offered.lines)).toEqual({ ok: true, value: { action: 'review', item: null } });
    expect(readLinesStep(form({ line: 'gi-9' }), offered.lines)).toMatchObject({ ok: false });
    for (const quantity of ['', '0', '-1', 'two', '1.2345']) expect(readLinesStep(form({ quantity }), offered.lines)).toMatchObject({ ok: false });
    expect(readLinesStep(form({ next: 'search' }), offered.lines)).toEqual({ ok: false, problem: 'Choose what to do next.' });
  });

  it('adds the same receipt line to one line, and words the summary and the review', () => {
    const line: ReturnLine = { grItemId: 'gi-1', productId: 'p-1', label: 'RICE25 Rice', uom: 'BAG', quantity: 2 };
    const lines = addLine(addLine([], line), { ...line, quantity: 1.5 });
    expect(lines).toEqual([{ ...line, quantity: 3.5 }]);
    expect(linesSummary([])).toBe('Nothing to return yet.');
    expect(linesSummary(lines, 'Added RICE25.')).toBe('Added RICE25.\n\nGoing back (1 item):\n1. RICE25 Rice · 3.5 BAG');
    expect(reviewText({ header: { receiptId: 'gr-1', reason: 'WRONG_ITEM', remarks: 'Not ours' }, receiptNumber: 'GR-0042', supplierName: 'Anand Foods', lines })).toBe(
      'Supplier: Anand Foods\nGoods receipt: GR-0042\nReason: Wrong item\nRemarks: Not ours\n\n1. RICE25 Rice · 3.5 BAG',
    );
  });
});

describe('the live supplier return endpoint', () => {
  const user = { id: 'u1', companyId: 'c1', shopId: 'w-1', permissions: ['shop:write'] };
  const receipts = [{ id: 'gr-1', number: 'GR-0042', supplier: 'Anand Foods', shopId: 'w-1' }, { id: 'gr-2', number: 'GR-0043', supplier: 'Ravi Traders', shopId: 'w-1' }];
  const sessionRow = (context: unknown, over: Json = {}) => ({ id: 's1', flowKey: SUPPLIER_RETURN_V2_FLOW, userChannelLinkId: 'link1', context, ...over });
  // Two lines on the receipt: rice (10 received) and a serial-numbered phone (1 received).
  const receipt = {
    grNumber: 'GR-0042',
    supplierName: 'Anand Foods',
    shopId: 'w-1',
    items: [
      { id: 'gi-1', productId: 'p-1', quantity: 10, uom: 'BAG', product: { productCode: 'RICE25', description: 'Rice 25 kg bag', isSerialised: false } },
      { id: 'gi-2', productId: 'p-2', quantity: 1, uom: 'NOS', product: { productCode: 'PHONE', description: 'Phone', isSerialised: true } },
    ],
  };

  function build(opts: { context?: unknown; session?: Json | null; allowed?: boolean; receipt?: unknown; taken?: Array<{ goodsReceiptItemId: string; quantity: number }>; supplier?: unknown } = {}) {
    const sessions = {
      peek: jest.fn(async () => (opts.session === null ? { ok: false, reason: 'unknown' } : { ok: true, session: sessionRow(opts.context ?? null, opts.session ?? {}) })),
      saveContext: jest.fn().mockResolvedValue(true),
    };
    const prisma = {
      userChannelLink: { findUnique: jest.fn().mockResolvedValue({ id: 'link1' }) },
      goodsReceiptHeader: { findFirst: jest.fn().mockResolvedValue(opts.receipt === undefined ? receipt : opts.receipt) },
      supplierReturnItem: { findMany: jest.fn().mockResolvedValue(opts.taken ?? []) },
      supplier: { findFirst: jest.fn().mockResolvedValue(opts.supplier === undefined ? { id: 'sup-1' } : opts.supplier) },
    };
    const form = { mayCreate: jest.fn().mockResolvedValue(opts.allowed ?? true), loadReceipts: jest.fn().mockResolvedValue(receipts) };
    const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
    const endpoint = { register: jest.fn() };
    const handler = new SupplierReturnFlowEndpoint(prisma as never, sessions as never, form as never, links as never, endpoint as never);
    return { handler, sessions, prisma, form, endpoint };
  }
  const header = { receiptId: 'gr-1', reason: 'DAMAGED', remarks: '' };
  const inLines = (lines: ReturnLine[] = []): ReturnFlowContext => ({ offered: { receipts: ['gr-1', 'gr-2'], lines: ['gi-1'] }, header, lines });
  const request = (data: Json) => ({ action: 'data_exchange', flow_token: 'tok', data });

  it('registers itself, serves only its own forms, and refuses a person who may not return goods', async () => {
    const { handler, endpoint } = build();
    handler.onModuleInit();
    expect(endpoint.register).toHaveBeenCalledWith(handler);
    expect(await handler.serves('tok')).toBe(true);
    expect(await build({ session: { flowKey: 'goods_issue_v2' } }).handler.serves('tok')).toBe(false);
    expect(await build({ session: null }).handler.handle({ action: 'INIT', flow_token: 'tok' })).toEqual({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });
    expect(await build({ allowed: false }).handler.handle({ action: 'INIT', flow_token: 'tok' })).toEqual({ data: { error_message: 'Your account may not return goods to a supplier.' } });
  });

  it('opens on the receipt screen with the latest posted receipts, newest first, and remembers what it offered', async () => {
    const { handler, sessions } = build();
    const res = await handler.handle({ action: 'INIT', flow_token: 'tok' });
    expect(res.screen).toBe(RECEIPT_SCREEN);
    expect((res.data.receipts as Array<{ id: string; title: string }>).map((r) => [r.id, r.title])).toEqual([['gr-1', 'GR-0042 Anand Foods'], ['gr-2', 'GR-0043 Ravi Traders']]);
    expect((res.data.reasons as Array<{ id: string }>).map((r) => r.id)).toEqual(['DAMAGED', 'WRONG_ITEM', 'EXPIRED', 'EXCESS']);
    expect(sessions.saveContext).toHaveBeenCalledWith('s1', { offered: { receipts: ['gr-1', 'gr-2'], lines: [] }, lines: [] });
  });

  it('lists only what can still go back: what was received less every earlier return that still holds goods', async () => {
    const { handler, sessions, prisma } = build({ context: { offered: { receipts: ['gr-1'], lines: [] }, lines: [] }, taken: [{ goodsReceiptItemId: 'gi-1', quantity: 4 }] });
    const res = await handler.handle(request({ step: 'receipt', receipt: 'gr-1', reason: 'EXPIRED', remarks: 'Past date' }));
    expect(res.screen).toBe(LINES_SCREEN);
    // Rice: 10 received, 4 already on an earlier return: 6 left. The serial-numbered phone is not listed, and the form says so.
    expect(res.data.lines).toEqual([{ id: 'gi-1', title: 'RICE25 (6 BAG left)' }]);
    expect(res.data.summary).toBe('1 serial-numbered item is not listed: return them in the app.\n\nNothing to return yet.');
    expect(sessions.saveContext.mock.calls.at(-1)![1]).toMatchObject({ header: { receiptId: 'gr-1', reason: 'EXPIRED', remarks: 'Past date' }, offered: { lines: ['gi-1'] }, lines: [] });
    // The receipt is read again: posted, in this person's stores and company. Earlier returns are counted as the API counts them.
    expect(prisma.goodsReceiptHeader.findFirst.mock.calls[0]![0]).toMatchObject({ where: { id: 'gr-1', status: 'POSTED', shop: { companyId: 'c1' } } });
    expect(prisma.supplierReturnItem.findMany.mock.calls[0]![0].where.header.status.in).toEqual(['DRAFT', 'SUBMITTED', 'ACKNOWLEDGED', 'DONE', 'POSTED']);
  });

  it('shows the receipt screen again, with what was typed, when the receipt is gone or has nothing left', async () => {
    const gone = await build({ context: { offered: { receipts: ['gr-1'], lines: [] }, lines: [] }, receipt: null }).handler.handle(request({ step: 'receipt', receipt: 'gr-1', reason: 'DAMAGED', remarks: 'keep me' }));
    expect(gone.screen).toBe(RECEIPT_SCREEN);
    expect(gone.data.error_message).toBe('That goods receipt is no longer available. Choose another.');
    expect((gone.data.init_values as Record<string, string>).remarks).toBe('keep me');
    const used = await build({ context: { offered: { receipts: ['gr-1'], lines: [] }, lines: [] }, taken: [{ goodsReceiptItemId: 'gi-1', quantity: 10 }] }).handler.handle(request({ step: 'receipt', receipt: 'gr-1', reason: 'DAMAGED', remarks: '' }));
    expect(used.screen).toBe(RECEIPT_SCREEN);
    expect(used.data.error_message).toContain('serial number');
    const bad = await build({ context: { offered: { receipts: ['gr-1'], lines: [] }, lines: [] } }).handler.handle(request({ step: 'receipt', receipt: 'gr-evil', reason: 'DAMAGED', remarks: '' }));
    expect(bad.data.error_message).toBe('Choose the goods receipt from the list.');
  });

  it('turns away a receipt whose supplier is not an active supplier on file, on the first screen, instead of drafting something that arrives blocked', async () => {
    const { handler, sessions, prisma } = build({ context: { offered: { receipts: ['gr-1'], lines: [] }, lines: [] }, supplier: null });
    const res = await handler.handle(request({ step: 'receipt', receipt: 'gr-1', reason: 'DAMAGED', remarks: '' }));
    expect(res.screen).toBe(RECEIPT_SCREEN);
    expect(res.data.error_message).toBe('Anand Foods is not an active supplier on file, so a return cannot be made from here. Return those goods in the app.');
    expect(prisma.supplier.findFirst.mock.calls[0]![0]).toMatchObject({ where: { companyId: 'c1', isActive: true, supplierName: { equals: 'Anand Foods', mode: 'insensitive' } } });
    expect(sessions.saveContext).not.toHaveBeenCalled();
  });

  it('never answers an add with the screen it was asked on, and every answer is a screen the routing model allows from there', async () => {
    const routes = SUPPLIER_RETURN_V2_FLOW_JSON.routing_model as Record<string, string[]>;
    let lines: ReturnLine[] = [];
    for (let n = 1; n <= MAX_ITEM_SCREENS; n++) {
      const here = itemsScreenId(n);
      const { handler, sessions } = build({ context: inLines(lines) });
      const next = n < MAX_ITEM_SCREENS ? 'add' : 'review';
      const res = await handler.handle({ action: 'data_exchange', screen: here, flow_token: 'tok', data: { step: 'lines', n: String(n), line: 'gi-1', quantity: '0.5', next } });
      expect(res.data.error_message).toBeUndefined();
      expect(res.screen).not.toBe(here);
      expect(routes[here]).toContain(res.screen);
      lines = (sessions.saveContext.mock.calls.at(-1)![1] as ReturnFlowContext).lines;
    }
  });

  it('adds a line within what is left, goes on to the NEXT item screen, and never lets the same line go over it in two steps', async () => {
    const { handler, sessions } = build({ context: inLines() });
    const first = await handler.handle(request({ step: 'lines', n: '1', line: 'gi-1', quantity: '4', next: 'add' }));
    expect(first.screen).toBe('ITEMS_2');
    expect(first.data.summary).toBe('Added RICE25.\n\nGoing back (1 item):\n1. RICE25 Rice 25 kg bag · 4 BAG');
    expect(sessions.saveContext.mock.calls.at(-1)![1]).toMatchObject({ lines: [{ grItemId: 'gi-1', productId: 'p-1', quantity: 4, uom: 'BAG' }] });

    const line: ReturnLine = { grItemId: 'gi-1', productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'BAG', quantity: 8 };
    const over = await build({ context: inLines([line]) }).handler.handle(request({ step: 'lines', n: '2', line: 'gi-1', quantity: '3', next: 'add' }));
    expect(over.screen).toBe('ITEMS_2');
    expect(over.data.error_message).toBe('Only 10 BAG of RICE25 can still be returned (8 is already on this return).');
    const tooMany = await build({ context: inLines() }).handler.handle(request({ step: 'lines', line: 'gi-1', quantity: '11', next: 'add' }));
    expect(tooMany.data.error_message).toBe('Only 10 BAG of RICE25 can still be returned.');
  });

  it('refuses a line that was never offered, a serial-numbered one, and a full return', async () => {
    const bad = await build({ context: inLines() }).handler.handle(request({ step: 'lines', line: 'gi-2', quantity: '1', next: 'add' }));
    expect(bad.data.error_message).toBe('That item is not on the receipt. Choose another.');
    const full: ReturnLine[] = Array.from({ length: MAX_LINES }, (_, i) => ({ grItemId: `x-${i}`, productId: `p-${i}`, label: `X${i}`, uom: 'BAG', quantity: 1 }));
    const over = await build({ context: inLines(full) }).handler.handle(request({ step: 'lines', line: 'gi-1', quantity: '1', next: 'add' }));
    expect(over.data.error_message).toContain(`at most ${MAX_LINES} items`);
  });

  it('goes on to the review with the receipt, supplier, reason and lines, and will not review an empty return', async () => {
    const line: ReturnLine = { grItemId: 'gi-1', productId: 'p-1', label: 'RICE25 Rice 25 kg bag', uom: 'BAG', quantity: 4 };
    const done = await build({ context: inLines([line]) }).handler.handle(request({ step: 'lines', line: '', quantity: '', next: 'review' }));
    expect(done.screen).toBe(REVIEW_SCREEN);
    expect(done.data.review).toBe('Supplier: Anand Foods\nGoods receipt: GR-0042\nReason: Damaged\n\n1. RICE25 Rice 25 kg bag · 4 BAG');
    const none = await build({ context: inLines() }).handler.handle(request({ step: 'lines', line: '', quantity: '', next: 'review' }));
    expect(none.screen).toBe(LINES_SCREEN);
    expect(none.data.error_message).toBe('Add at least one item first.');
  });

  it('reads a saved context back safely', () => {
    expect(readContext(null)).toEqual({ offered: { receipts: [], lines: [] }, lines: [] });
    expect(readContext({ offered: { receipts: ['gr-1', 7], lines: 'x' }, header, lines: [{ grItemId: 'gi-1' }, 'junk'] })).toEqual({ offered: { receipts: ['gr-1'], lines: [] }, header, lines: [{ grItemId: 'gi-1' }] });
  });
});
