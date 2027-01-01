import type { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER, AI_VISION } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import type { VisionAi } from '../src/modules/agent-platform/ai/provider/ai-provider.factory';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Card = { id: string; status: string; list?: { version: number; blockers: Array<{ text: string }> } };
type PhotoReply = { status: string; reply: string; draft: Card | null };

const photo = () => sharp({ create: { width: 320, height: 240, channels: 3, background: '#ffffff' } }).png().toBuffer();

const line = (written: string, quantity: number | null, rate: number | null) => ({ written, english: written, code: null, quantity, unit: 'pcs', rate, amount: null, mrp: null, crossedOut: false, note: null, unclear: [] });

const reading = (kind: string, lines: ReturnType<typeof line>[], party: { name: string; role: string } | null = null) => ({
  kind,
  language: 'en',
  legibility: 'clear',
  party: party && { phone: null, gstin: null, ...party },
  date: null,
  reference: null,
  total: null,
  lines,
  transcript: '',
  notes: null,
});

/**
 * Each kind of note chat can act on beyond purchases, approved through the real routes against the real services and
 * database. Only the two model calls are faked.
 */
describe('Note types chat can act on (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  let visionCalls = 0;
  let current: ReturnType<typeof reading>;
  let tool = '';

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    // Reading is off until a vision provider is chosen; "anthropic" is allowed under NODE_ENV=test and needs no network here.
    process.env.AI_VISION_PROVIDER = 'anthropic';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const chat = app.get<AiProvider>(AI_PROVIDER);
    const vision = app.get<VisionAi | null>(AI_VISION);
    if (!vision) throw new Error('The vision provider is not set up for this test');
    jest.spyOn(chat, 'isConfigured').mockReturnValue(true);
    jest.spyOn(vision.provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    const usage = (request: AiConversationRequest, inputTokens = 5_000, outputTokens = 1_000) =>
      request.onUsage?.({ model: request.model, provider: 'test', attempt: 1, round: 0, inputTokens, outputTokens, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
    jest.spyOn(vision.provider, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      visionCalls += 1;
      // About what a real photo reading costs on the best model (20 US cents).
      usage(request, 25_000, 5_000);
      return { text: JSON.stringify(current), usage: { inputTokens: 5_000, outputTokens: 1_000 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn', model: request.model };
    });
    // The chat model: given the reading in its context, it asks for the draft, as the real one does.
    jest.spyOn(chat, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      usage(request);
      const seen = `${request.userMessage}\n${JSON.stringify(request.history)}`;
      const number = Number(/Photo reading #(\d+)/.exec(seen)?.[1]);
      if (number) await request.executeTool({ id: 'call-1', name: tool, input: { reading: number } });
      return { text: 'I read your list.', usage: { inputTokens: 1_000, outputTokens: 100 }, toolCallCount: 1, toolErrorCount: 0, toolRounds: 1, stopReason: 'end_turn' };
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    delete process.env.AI_VISION_PROVIDER;
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  it('turns each kind of note into its record, approved through the real services', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    // Delivery notes are a module of their own, off until the company turns it on.
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'dispatch', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    const widget = (await asSystem(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId } }))).description;
    const onHand = async () => Number((await asSystem(() => prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } })))?.currentStock ?? 0);

    /** Sends a photo that reads as `next`, lets the chat model ask for `name`, and returns the draft. */
    const draftFrom = async (next: ReturnType<typeof reading>, name: string): Promise<Card> => {
      current = next;
      tool = name;
      const reply = ok<PhotoReply>(await api.post('/api/v1/assistant/photos').field('clientKey', randomUUID()).attach('files', await photo(), { filename: `${randomUUID()}.png`, contentType: 'image/png' }));
      if (!reply.draft) throw new Error(`No draft: ${reply.reply}`);
      return reply.draft;
    };
    const approve = async (draft: Card) => {
      const out = ok<{ status: string; reply: string }>(await api.post(`/api/v1/assistant/drafts/${draft.id}/approve`).send({}));
      if (out.status !== 'COMPLETED') throw new Error(`Not approved: ${out.reply}`);
    };

    // A customer not on file is added with their order.
    await approve(await draftFrom(reading('SALES_ORDER', [line(widget, 3, 25)], { name: 'Note Customer Selvi', role: 'customer' }), 'draft_sales_order_from_reading'));
    const selvi = await asSystem(() => prisma.customer.findFirstOrThrow({ where: { shopId: ctx.shopId, customerName: 'Note Customer Selvi' } }));
    const orders = await asSystem(() => prisma.salesOrderHeader.findMany({ where: { customerId: selvi.id }, include: { items: true } }));
    expect(orders.map((o) => o.items.map((i) => [Number(i.quantity), Number(i.unitPrice)]))).toEqual([[[3, 25]]]);

    // The same customer again: a quotation, and no second customer.
    await approve(await draftFrom(reading('QUOTATION_REQUEST', [line(widget, 4, null)], { name: 'Note Customer Selvi', role: 'customer' }), 'draft_quotation_from_reading'));
    expect(await asSystem(() => prisma.salesQuotationHeader.count({ where: { customerId: selvi.id } }))).toBe(1);
    expect(await asSystem(() => prisma.customer.count({ where: { shopId: ctx.shopId, customerName: 'Note Customer Selvi' } }))).toBe(1);

    await approve(await draftFrom(reading('PRICE_LIST', [line(widget, null, 31)]), 'draft_price_change_from_reading'));
    expect(Number((await asSystem(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId } }))).sellingPrice)).toBe(31);

    // Opening stock replaces what is there, up or down.
    await approve(await draftFrom(reading('OPENING_STOCK', [line(widget, 12, null)]), 'draft_opening_stock_from_reading'));
    expect(await onHand()).toBe(12);
    await approve(await draftFrom(reading('OPENING_STOCK', [line(widget, 7, null)]), 'draft_opening_stock_from_reading'));
    expect(await onHand()).toBe(7);

    // A count needs an approver the person chooses, and changes no stock until that approver acts.
    const approver = await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: 'OWNER' } });
      return prisma.user.create({ data: { name: 'Note Approver Kumar', email: `note-approver-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash('E2eApprover@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    const count = await draftFrom(reading('STOCK_COUNT', [line(widget, 5, null)]), 'draft_stocktake_from_reading');
    expect(count.list!.blockers.map((b) => b.text).join()).toContain('Who should approve');
    const chosen = ok<{ draft: Card }>(await api.patch(`/api/v1/assistant/drafts/${count.id}/list`).send({ version: count.list!.version, edits: [{ op: 'header', field: 'approver', value: approver.id }] })).draft;
    await approve(chosen);
    const sessions = await asSystem(() => prisma.stockCountSession.findMany({ where: { shopId: ctx.shopId }, include: { items: true } }));
    expect(sessions.map((s) => [s.status, s.approvalAssigneeId, s.items.map((i) => Number(i.countedQty))])).toEqual([['PENDING_APPROVAL', approver.id, [5]]]);
    expect(await onHand()).toBe(7);
    expect(visionCalls).toBe(6);

    // ── Notes made against something already recorded ──
    const supplier = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const fromSupplier = { name: supplier.supplierName, role: 'supplier' };
    const fromSelvi = { name: 'Note Customer Selvi', role: 'customer' };
    const patch = async (draft: Card, edits: unknown[]) => ok<{ draft: Card }>(await api.patch(`/api/v1/assistant/drafts/${draft.id}/list`).send({ version: draft.list!.version, edits })).draft;

    // A bill with nothing received yet: one approval receives the goods, puts them in stock and records the bill.
    const bill = await draftFrom({ ...reading('SUPPLIER_BILL', [line(widget, 5, 11)], fromSupplier), reference: 'SUP-INV-1' } as never, 'draft_supplier_bill_from_reading');
    expect(bill.list!.blockers).toEqual([]);
    await approve(bill);
    expect(await onHand()).toBe(12);
    const receipts = await asSystem(() => prisma.goodsReceiptHeader.findMany({ where: { shopId: ctx.shopId }, include: { supplierBills: true } }));
    expect(receipts.map((r) => [r.status, r.supplierBills.map((b) => b.supplierInvoiceNumber)])).toEqual([['POSTED', ['SUP-INV-1']]]);

    // Goods sent back against that receipt: why is asked, never guessed.
    const back = await draftFrom(reading('RETURN_NOTE', [line(widget, 2, null)], fromSupplier), 'draft_supplier_return_from_reading');
    expect(back.list!.blockers.map((b) => b.text).join()).toContain('Why are they going back?');
    await approve(await patch(back, [{ op: 'header', field: 'reason', value: 'Damaged' }]));
    expect(await asSystem(() => prisma.supplierReturn.count({ where: { supplierId: ctx.supplierId } }))).toBe(1);

    // Nothing of theirs is billed yet, so the owner says it comes back without a bill: never filled in by itself.
    const came = await draftFrom(reading('RETURN_NOTE', [line(widget, 1, 25)], fromSelvi), 'draft_customer_return_from_reading');
    expect(came.list!.blockers.map((b) => b.text).join()).toContain('Take them back without a bill?');
    await approve(await patch(came, [{ op: 'header', field: 'document', value: 'none' }]));
    expect(await asSystem(() => prisma.customerReturn.count({ where: { customerId: selvi.id } }))).toBe(1);

    // The order from the first note, confirmed, then delivered in part from a delivery note.
    ok(await api.post(`/api/v1/sales-orders/${orders[0]!.id}/confirm`).send({}));
    await approve(await draftFrom(reading('DELIVERY_NOTE', [line(widget, 2, null)], fromSelvi), 'draft_delivery_note_from_reading'));
    const notes = await asSystem(() => prisma.deliveryNote.findMany({ where: { customerId: selvi.id }, include: { items: true } }));
    expect(notes.map((n) => [n.salesOrderId, n.items.map((i) => Number(i.quantity))])).toEqual([[orders[0]!.id, [2]]]);

    // Goods already received and waiting for their bill: billed as they are, at the bill's own price, never received twice.
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: supplier.supplierName, items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 3, purchaseRate: 10 })] }),
    ).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));
    const stock = await onHand();
    const later = await draftFrom(reading('SUPPLIER_BILL', [line(widget, 3, 12)], fromSupplier), 'draft_supplier_bill_from_reading');
    expect(later.list!.blockers.map((b) => b.text).join()).toContain('more than the receipt');
    await approve(await patch(later, [{ op: 'set', line: 1, field: 'rate', value: 9 }]));
    expect(await onHand()).toBe(stock);
    const billed = await asSystem(() => prisma.supplierBillHeader.findFirstOrThrow({ where: { goodsReceiptId: gr }, include: { items: true } }));
    expect(billed.items.map((i) => [Number(i.quantity), Number(i.unitCost)])).toEqual([[3, 9]]);
    expect(visionCalls).toBe(11);
  });

  it('adds the supplier and opening stock a note brings, says how far a photo got, and deletes photos with their chat', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const send = async (next: ReturnType<typeof reading>, name: string) => {
      current = next;
      tool = name;
      const clientKey = randomUUID();
      const reply = ok<PhotoReply & { chat: { id: string } }>(await api.post('/api/v1/assistant/photos').field('clientKey', clientKey).attach('files', await photo(), { filename: `${clientKey}.png`, contentType: 'image/png' }));
      if (!reply.draft) throw new Error(`No draft: ${reply.reply}`);
      return { clientKey, chatId: reply.chat.id, draft: reply.draft };
    };
    const change = async (draft: Card, edits: unknown[]) => ok<{ draft: Card }>(await api.patch(`/api/v1/assistant/drafts/${draft.id}/list`).send({ version: draft.list!.version, edits })).draft;
    const approve = async (draft: Card) => {
      const out = ok<{ status: string; reply: string }>(await api.post(`/api/v1/assistant/drafts/${draft.id}/approve`).send({}));
      if (out.status !== 'COMPLETED') throw new Error(`Not approved: ${out.reply}`);
    };

    // A supplier who is not on file is added with their first order, along with what is new on it.
    const order = await send(reading('PURCHASE_ORDER', [line('Zebra Gadget Deluxe', 2, 50)], { name: 'Note Fresh Traders', role: 'supplier' }), 'draft_po_from_reading');
    await approve(await change(order.draft, [{ op: 'add_new_products' }, { op: 'set', line: 1, field: 'sellingPrice', value: 70 }]));
    const supplier = await asSystem(() => prisma.supplier.findFirstOrThrow({ where: { companyId: ctx.companyId, supplierName: 'Note Fresh Traders' } }));
    expect(await asSystem(() => prisma.purchaseOrderHeader.count({ where: { supplierId: supplier.id } }))).toBe(1);

    // How far the photos got is known by the key they were sent under.
    expect(ok<{ stage: unknown }>(await api.get(`/api/v1/assistant/photos/progress/${order.clientKey}`)).stage).toEqual({ step: 'answering', lines: 1 });

    // A product list, with its quantities recorded as opening stock because the person asked.
    const list = await send(reading('PRODUCT_LIST', [line('Yak Butter Tin Large', 6, 30)]), 'draft_products_from_reading');
    await approve(await change(list.draft, [{ op: 'record_opening_stock', value: true }]));
    const made = await asSystem(() => prisma.product.findFirstOrThrow({ where: { companyId: ctx.companyId, description: 'Yak Butter Tin Large' } }));
    expect(Number((await asSystem(() => prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shopId, productId: made.id } } }))).currentStock)).toBe(6);

    // Deleting the chat takes its photos and what was read from them.
    const readings = () => asSystem(() => prisma.documentReading.count({ where: { conversationId: list.chatId } }));
    expect(await readings()).toBe(1);
    ok(await api.delete(`/api/v1/assistant/chats/${list.chatId}`));
    expect(await readings()).toBe(0);
  });
});

