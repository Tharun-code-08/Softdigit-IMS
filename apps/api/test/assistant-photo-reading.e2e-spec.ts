import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER, AI_VISION } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import type { VisionAi } from '../src/modules/agent-platform/ai/provider/ai-provider.factory';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { ProductsService } from '../src/modules/products/products.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Usage = { percentUsed: number; state: string; resetsAt: string };
type Line = { index: number; name: string; quantity: number | null; rate: number | null; sellingPrice: number | null; removed: boolean; isNew: boolean };
type Card = { id: string; status: string; type: string; list?: { version: number; lines: Line[]; blockers: Array<{ line: number | null; text: string }> } };
type PhotoReply = { status: string; reply: string; draft: Card | null; chat: { id: string } };

// Real photo handling (sharp) on a real PNG; only the two model calls are faked.
const photo = () => sharp({ create: { width: 320, height: 240, channels: 3, background: '#ffffff' } }).png().toBuffer();

const line = (written: string, quantity: number | null, rate: number | null, unclear: string[] = []) => ({
  written,
  english: written,
  code: null,
  quantity,
  unit: 'pcs',
  rate,
  amount: null,
  mrp: null,
  crossedOut: false,
  note: null,
  unclear,
});

/** What the vision model would send back for a handwritten list of three new products. */
const READING = {
  kind: 'PRODUCT_LIST',
  language: 'en',
  legibility: 'clear',
  party: null,
  date: null,
  reference: null,
  total: null,
  lines: [line('Zebra Pencil Box', 10, 40), line('Rhino Eraser', 5, 12), line('Panda Sharpener', 8, 7, ['rate'])],
  transcript: 'Zebra Pencil Box 10 @40\nRhino Eraser 5 @12\nPanda Sharpener 8 @7?',
  notes: null,
};

/**
 * A photo of a product list, end to end through the real HTTP routes, real photo preparation, matching, storage,
 * drafting, editing in place and approval. Only the two model calls are faked: the vision call returns a fixed
 * reading, and the chat model asks for the draft the way the real one does (a tool call). The same allowance counts
 * the photo and the question.
 */
describe('Photo reading in the assistant (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  let visionCalls = 0;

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
      return { text: JSON.stringify(READING), usage: { inputTokens: 5_000, outputTokens: 1_000 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn', model: request.model };
    });
    // The chat model: given the reading in its context, it asks for the draft, as the real one does.
    jest.spyOn(chat, 'runConversation').mockImplementation(async (request: AiConversationRequest) => {
      usage(request);
      const seen = `${request.userMessage}\n${JSON.stringify(request.history)}`;
      const number = Number(/Photo reading #(\d+)/.exec(seen)?.[1]);
      if (number) await request.executeTool({ id: 'call-1', name: 'draft_products_from_reading', input: { reading: number, price_is: 'purchase' } });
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

  it('reads a photo, drafts the products, lets the person edit the list with no AI call, then creates them once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const usageBefore = ok<Usage>(await api.get('/api/v1/assistant/usage'));
    expect(usageBefore.percentUsed).toBe(0);

    const reply = ok<PhotoReply>(
      await api.post('/api/v1/assistant/photos').field('clientKey', randomUUID()).attach('files', await photo(), { filename: 'list.png', contentType: 'image/png' }),
    );
    expect({ status: reply.status, reply: reply.reply }).toEqual({ status: 'ok', reply: expect.any(String) });
    expect(visionCalls).toBe(1);
    const draft = reply.draft!;
    expect(draft.status).toBe('WAITING_APPROVAL');
    const names = draft.list!.lines.map((l) => l.name);
    expect(names).toEqual(expect.arrayContaining(['Zebra Pencil Box', 'Rhino Eraser', 'Panda Sharpener']));

    // The reading is kept for later turns, with the photo, against the company.
    const kept = await asSystem(() => prisma.documentReading.findMany({ where: { companyId: ctx.companyId } }));
    expect(kept).toHaveLength(1);

    // The photo and the question are paid for from the one allowance of the person: a share, never money.
    const usageAfter = ok<Usage>(await api.get('/api/v1/assistant/usage'));
    expect(usageAfter.percentUsed).toBeGreaterThan(0);

    // One line was flagged unclear and the new products have no selling price: approval is blocked until they are fixed.
    const blocked = ok<{ status: string; reply: string }>(await api.post(`/api/v1/assistant/drafts/${draft.id}/approve`).send({}));
    expect(blocked.status).toBe('WAITING_APPROVAL');
    const stillWaiting = ok<{ draft: Card | null }>(await api.get(`/api/v1/assistant/chats/${reply.chat.id}`)).draft!;
    expect(stillWaiting.status).toBe('WAITING_APPROVAL');
    expect(stillWaiting.list!.blockers.length).toBeGreaterThan(0);

    // Edit in place, directly (no AI): remove a line, set a price, confirm the unclear one, give selling prices.
    const lines = stillWaiting.list!.lines;
    const rhino = lines.find((l) => l.name === 'Rhino Eraser')!;
    const panda = lines.find((l) => l.name === 'Panda Sharpener')!;
    const edited = ok<{ draft: Card }>(
      await api.patch(`/api/v1/assistant/drafts/${draft.id}/list`).send({
        version: stillWaiting.list!.version,
        edits: [{ op: 'remove', line: rhino.index }, { op: 'set', line: panda.index, field: 'rate', value: 9 }, { op: 'confirm' }, { op: 'selling_price_same_as_purchase' }],
      }),
    ).draft;
    expect(edited.list!.lines.find((l) => l.index === rhino.index)!.removed).toBe(true);
    expect(edited.list!.blockers).toHaveLength(0);
    expect(visionCalls).toBe(1);

    // A stale version is refused rather than overwriting what changed since.
    const stale = await api.patch(`/api/v1/assistant/drafts/${draft.id}/list`).send({ version: stillWaiting.list!.version, edits: [{ op: 'restore', line: rhino.index }] });
    expect(stale.status).toBeGreaterThanOrEqual(400);

    const decision = ok<{ status: string }>(await api.post(`/api/v1/assistant/drafts/${draft.id}/approve`).send({}));
    expect(decision.status).toBe('COMPLETED');

    const made = await asSystem(() =>
      prisma.product.findMany({ where: { companyId: ctx.companyId, description: { in: ['Zebra Pencil Box', 'Rhino Eraser', 'Panda Sharpener'] } }, select: { description: true, purchasePrice: true, sellingPrice: true } }),
    );
    // The line that was left out is not created; the confirmed one has the corrected rate, and its selling price follows it.
    expect(made.map((p) => p.description).sort()).toEqual(['Panda Sharpener', 'Zebra Pencil Box']);
    const sharpener = made.find((p) => p.description === 'Panda Sharpener')!;
    expect([Number(sharpener.purchasePrice), Number(sharpener.sellingPrice)]).toEqual([9, 9]);

    // Approving again changes nothing.
    const again = await api.post(`/api/v1/assistant/drafts/${draft.id}/approve`).send({});
    expect(again.status).toBeLessThan(500);
    const count = await asSystem(() => prisma.product.count({ where: { companyId: ctx.companyId, description: 'Zebra Pencil Box' } }));
    expect(count).toBe(1);
  });
  it('tells how many pages it takes, refuses more before anything is saved, and says where a paper stands', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const stranger = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const bytes = await photo();
    const send = (clientKey: string, pages: number) => {
      const request = api.post('/api/v1/assistant/photos').field('clientKey', clientKey).field('message', 'what is this').field('page', '/purchase-orders');
      for (let page = 1; page <= pages; page += 1) void request.attach('files', bytes, { filename: `page-${page}.png`, contentType: 'image/png' });
      return request;
    };
    const standing = async (who: typeof api, clientKey: string) => ok<{ turn: { id: string; chatId: string; outcome: string } | null }>(await who.get(`/api/v1/assistant/photos/progress/${clientKey}`)).turn;
    const before = visionCalls;

    expect(ok<{ photos: unknown }>(await api.get('/api/v1/assistant/status')).photos).toEqual({ pages: 4, bytesEach: 12 * 1024 * 1024, pdf: true });
    const tooMany = randomUUID();
    const refused = await send(tooMany, 5);
    expect([refused.status, JSON.stringify(refused.body)]).toEqual([400, expect.stringContaining('TOO_MANY_PAGES')]);
    expect(await standing(api, tooMany)).toBeNull();
    expect(ok<{ chats: unknown[] }>(await api.get('/api/v1/assistant/chats')).chats).toEqual([]);
    expect(visionCalls).toBe(before);
    expect(ok<Usage>(await api.get('/api/v1/assistant/usage')).percentUsed).toBe(0);

    // The same key was never used, so the paper goes with four pages. Sent again, it is the same paper.
    const first = ok<PhotoReply & { turnId: string }>(await send(tooMany, 4));
    expect(ok<PhotoReply & { turnId: string }>(await send(tooMany, 4)).turnId).toBe(first.turnId);
    expect(visionCalls).toBe(before + 1);
    expect(await standing(api, tooMany)).toEqual({ id: first.turnId, chatId: first.chat.id, outcome: 'complete' });
    expect(await standing(authed(app, stranger.token), tooMany)).toBeNull();
    const [kept] = await asSystem(() => prisma.message.findMany({ where: { clientKey: tooMany, direction: 'IN' }, select: { payload: true } }));
    expect(kept!.payload).toEqual({ page: '/purchase-orders' });

    await api.delete(`/api/v1/assistant/chats/${first.chat.id}`).expect(204);
    expect(await standing(api, tooMany)).toBeNull();
  });

  it('reads a file sent again under the same Idempotency-Key only once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const key = `photo-${randomUUID()}`;
    const bytes = await photo();
    const send = (file: Buffer) => api.post('/api/v1/assistant/files').set('Idempotency-Key', key).attach('file', file, { filename: 'list.png', contentType: 'image/png' });
    const before = visionCalls;

    const first = ok<{ status: string; reply: string; draft: Card | null }>(await send(bytes));
    const again = ok<{ status: string; reply: string; draft: Card | null }>(await send(bytes));
    expect(first.status).toBe('ok');
    expect({ reply: again.reply, draft: again.draft?.id }).toEqual({ reply: first.reply, draft: first.draft?.id });
    expect(visionCalls).toBe(before + 1);

    const other = await sharp({ create: { width: 400, height: 240, channels: 3, background: '#ffffff' } }).png().toBuffer();
    expect((await send(other)).status).toBe(409);
    expect(visionCalls).toBe(before + 1);
  });

  it('adds a list of new products all or nothing: one bad row adds none', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const products = app.get(ProductsService);
    const user = await asSystem(() => app.get(PrismaService).user.findUniqueOrThrow({ where: { id: ctx.user.id } }));
    expect(user.id).toBe(ctx.user.id);
    const shop = await asSystem(() => prisma.shop.findUniqueOrThrow({ where: { id: ctx.shopId }, select: { shopNumber: true } }));
    const row = (description: string) => ({ description, category: 'General', uom: 'pcs', purchasePrice: 5, sellingPrice: 8, openingStock: 0, minStockLevel: 0, shopNumber: shop.shopNumber });
    const requestUser = { ...ctx.user, companyId: ctx.companyId, shopId: ctx.shopId, tenantShopIds: [ctx.shopId], permissions: ['product:write', 'product:read'] } as never;

    await expect(
      TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, () =>
        products.bulkUpsert(requestUser, { rows: [row('Atomic Good One'), { ...row('Atomic Bad'), shopNumber: 'NO-SUCH-PLANT' }] } as never, { atomic: true }),
      ),
    ).rejects.toMatchObject({ response: { code: 'BULK_PRODUCTS_FAILED' } });
    expect(await asSystem(() => prisma.product.count({ where: { companyId: ctx.companyId, description: { startsWith: 'Atomic ' } } }))).toBe(0);

    const made = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, () =>
      products.bulkUpsert(requestUser, { rows: [row('Atomic Good One'), row('Atomic Good Two')] } as never, { atomic: true }),
    );
    expect(made.created).toBe(2);
    expect(await asSystem(() => prisma.product.count({ where: { companyId: ctx.companyId, description: { startsWith: 'Atomic ' } } }))).toBe(2);
  });
});
