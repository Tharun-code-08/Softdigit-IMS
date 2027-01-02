import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { CANNOT_OPEN } from '../src/modules/agent-platform/ai/tools/read/record-read-tools.service';
import { COUNT_IS_BLIND } from '../src/modules/agent-platform/ai/tools/read/record-views';
import { FreeAnswerService } from '../src/modules/agent-platform/free-answers/free-answer.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { setModule } from './helpers/module-config';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type NamedRecord = { kind: string; id: string; number: string };
type Turn = { status: string; chat: { id: string }; turnId: string; message: { text: string; outcome: string; records?: NamedRecord[] } | null };
type Told = Record<string, unknown> & { lines?: Array<Record<string, unknown>> };
type Order = { id: string; poNumber: string };
type Api = ReturnType<typeof authed>;

const PASSWORD = 'E2eRecord@12345';

/**
 * Questions about one record: the page it was asked on goes to the model and stays with the question, `open_record` reads the
 * record as the person, and the answer names its records after a reload too. The model is a stand-in that opens what a test
 * tells it to; everything behind it is real, row-level security included.
 */
describe('Questions about one record (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let model: (request: AiConversationRequest) => Promise<string>;
  let freeAnswers: jest.SpyInstance;
  const asked: AiConversationRequest[] = [];
  jest.setTimeout(300_000);

  const asSystem = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);
  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    freeAnswers = jest.spyOn(app.get(FreeAnswerService), 'tryAnswer').mockResolvedValue(null);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (request) => {
      asked.push(request);
      const text = await model(request);
      return { text, usage: { inputTokens: 10, outputTokens: 5 }, toolCallCount: 1, toolErrorCount: 0, toolRounds: 1, stopReason: 'end_turn' };
    });
  });
  beforeEach(() => {
    asked.length = 0;
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ask = (api: Api, message: string, more: { page?: string; clientKey?: string; chatId?: string } = {}) => api.post('/api/v1/assistant/chats/messages').send({ message, clientKey: randomUUID(), ...more });

  /** What `open_record` tells this person when the model calls it with `input`. */
  async function toldTo(api: Api, input: Record<string, unknown>): Promise<Told> {
    let told = '';
    model = async (request) => {
      told = (await request.executeTool({ id: 'call-1', name: 'open_record', input })).content;
      return 'I looked at it.';
    };
    ok(await ask(api, 'What about this one?'));
    return JSON.parse(told) as Told;
  }

  const person = async (ctx: WorkflowContext, role: RoleName) => {
    const user = await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({ data: { name: `${role} person`, email: `records-${uniqueCode(role).toLowerCase()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId: ctx.shopId, isActive: true } });
    });
    return { user, api: authed(app, (await login(app, user.email, PASSWORD)).accessToken) };
  };

  const anotherShop = async (ctx: WorkflowContext) => {
    const tag = uniqueCode('T');
    return ok<{ id: string }>(
      await authed(app, ctx.token).post('/api/v1/shops').send({ shopNumber: `T-${tag}`.slice(0, 20), shopName: `Town ${tag}`, address: 'Town Street', contactPerson: 'Town lead', mobile: '+919000000009', email: `town-${tag.toLowerCase()}@e2e.local` }),
    ).id;
  };

  const confirmedOrder = async (ctx: WorkflowContext, orderQty: number, shopId = ctx.shopId): Promise<Order> => {
    const api = authed(app, ctx.token);
    const order = ok<Order>(await api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId, supplier: 'x', supplierId: ctx.supplierId, items: [{ productId: ctx.productId, orderQty, rate: 10 }] }));
    ok(await api.post(`/api/v1/purchase-orders/${order.id}/confirm`));
    return order;
  };

  const received = async (ctx: WorkflowContext, quantity: number, purchaseOrderId?: string) => {
    const api = authed(app, ctx.token);
    const receipt = ok<{ id: string; grNumber: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, purchaseOrderId, supplierName: 'E2E Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 10 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${receipt.id}/post`));
    return receipt;
  };

  it('opens the order of the page, says what is still to come, and names it under the answer after a reload too', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const order = await confirmedOrder(ctx, 10);
    const receipt = await received(ctx, 4, order.id);

    let told: Told = {};
    model = async (request) => {
      told = JSON.parse((await request.executeTool({ id: 'call-1', name: 'open_record', input: { kind: 'purchase-order', id: order.id } })).content) as Told;
      return `On **${order.poNumber}** 6 are still to come. ${receipt.grNumber} brought 4.`;
    };
    const turn = ok<Turn>(await ask(api, 'What is still to come?', { page: `/purchase-orders/${order.id}?tab=lines` }));
    expect(asked[0]!.system).toContain(`one purchase order (kind purchase-order, id ${order.id})`);
    expect(asked[0]!.system).not.toContain('tab=lines');
    expect(told).toMatchObject({ number: order.poNumber, state: 'Partially received', linesStillToCome: 1, lines: [{ ordered: 10, received: 4, stillToCome: 6 }], receipts: expect.stringContaining(receipt.grNumber) });

    const named = [{ kind: 'purchase-order', id: order.id, number: order.poNumber }, { kind: 'goods-receipt', id: receipt.id, number: receipt.grNumber }];
    expect(turn.message?.records).toEqual(named);
    const reloaded = ok<{ messages: Array<{ role: string; records?: NamedRecord[] }> }>(await api.get(`/api/v1/assistant/chats/${turn.chat.id}`));
    expect(reloaded.messages.map(({ role, records }) => [role, records])).toEqual([['user', undefined], ['assistant', named]]);

    // By its number, and by the figure at the end of it.
    for (const number of [order.poNumber, `PO ${Number(/(\d+)$/.exec(order.poNumber)![1])}`]) expect([number, (await toldTo(api, { kind: 'purchase-order', number })).id]).toEqual([number, order.id]);
  });

  it('says how late a bill is, and what its customer owes in all', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const day = (back: number) => new Date(Date.parse(todayDateString()) - back * 86_400_000).toISOString().slice(0, 10);
    const invoice = ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 500, invoiceDate: day(30), dueDate: day(21) }));
    const page = ok<{ totalValue: string }>(await api.get(`/api/v1/invoices/${invoice.id}`));
    expect(await toldTo(api, { kind: 'invoice', id: invoice.id })).toMatchObject({ number: invoice.invoiceNumber, overdue: true, daysOverdue: 21, stillOwed: Number(page.totalValue).toFixed(2) });
    expect(await toldTo(api, { kind: 'customer', id: ctx.customerId })).toMatchObject({ owesUs: { total: '500.00', late: '500.00', openBills: 1 } });
    expect(await toldTo(api, { kind: 'supplier', id: ctx.supplierId })).toMatchObject({ weOwe: { total: '0.00' } });

    // Paying suppliers needs their bills, so it goes first.
    for (const module of ['supplier-payments', 'supplier-bills'] as const) await setModule(app, ctx, module, false);
    expect(await toldTo(api, { kind: 'supplier', id: ctx.supplierId })).toMatchObject({ weOwe: 'not shown to you' });
    expect(await toldTo(api, { kind: 'supplier-bill', number: '1' })).toEqual({ problem: expect.stringContaining('not enabled') });
  });

  it('tells nobody else about a record, and not that it exists', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const stranger = await seedWorkflowMasterData(app);
    const town = await anotherShop(ctx);
    const here = await confirmedOrder(ctx, 10);
    const there = await confirmedOrder(ctx, 10, town);
    const nowhere = { problem: CANNOT_OPEN };
    const open = (api: Api, input: Record<string, unknown>) => toldTo(api, { kind: 'purchase-order', ...input });

    // Another company: by id, by number, and for an id that is nobody's the same words.
    const other = authed(app, stranger.token);
    for (const input of [{ id: here.id }, { number: here.poNumber }, { id: randomUUID() }]) expect(await open(other, input)).toEqual(nowhere);

    // Another shop of the same company.
    const staff = await person(ctx, RoleName.WAREHOUSE_STAFF);
    expect(await open(staff.api, { id: here.id })).toMatchObject({ number: here.poNumber });
    for (const input of [{ id: there.id }, { number: there.poNumber }, { id: randomUUID() }]) expect(await open(staff.api, input)).toEqual(nowhere);

    // That shop is theirs now, but in a role that reads no orders there. What that role may read there is open.
    await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.EMPLOYEE } });
      await prisma.userShopAccess.create({ data: { userId: staff.user.id, companyId: ctx.companyId, shopId: town, roleId } });
    });
    for (const input of [{ id: there.id }, { number: there.poNumber }]) expect(await open(staff.api, input)).toEqual(nowhere);
    const bill = ok<{ id: string; invoiceNumber: string }>(
      await authed(app, ctx.token).post('/api/v1/invoices').send({ shopId: town, customerId: ok<{ id: string }>(await authed(app, ctx.token).post('/api/v1/customers').send({ customerName: 'Town buyer', shopId: town })).id, totalValue: 50, invoiceDate: todayDateString() }),
    );
    expect(await toldTo(staff.api, { kind: 'invoice', id: bill.id })).toMatchObject({ number: bill.invoiceNumber });

    // A role without the right: no word about the order, whether it is there or not.
    const sales = await person(ctx, RoleName.SALES);
    const refused = await open(sales.api, { id: here.id });
    expect(refused).toEqual({ problem: expect.stringContaining('access') });
    expect(await open(sales.api, { id: randomUUID() })).toEqual(refused);
  });

  it('asks again about the page a question was first asked on, and never takes a stored answer for it', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const [first, second] = [randomUUID(), randomUUID()];
    const clientKey = randomUUID();
    model = async () => {
      throw new Error('provider down');
    };
    expect(ok<Turn>(await ask(api, 'Is this overdue?', { clientKey, page: `/invoices/${first}?from=secret-name` })).status).toBe('failure');
    expect(freeAnswers).toHaveBeenLastCalledWith(expect.objectContaining({ aboutRecord: true }));
    model = async () => 'I can’t open that record.';
    expect(ok<Turn>(await ask(api, 'Is this overdue?', { clientKey, page: `/purchase-orders/${second}` })).status).toBe('ok');
    const system = asked.at(-1)!.system;
    expect(system).toContain(`kind invoice, id ${first}`);
    expect(system).not.toContain(second);

    const [kept] = await asSystem(() => prisma.message.findMany({ where: { clientKey, direction: 'IN' }, select: { payload: true } }));
    expect(kept!.payload).toMatchObject({ page: `/invoices/${first}` });
    expect(JSON.stringify(kept)).not.toContain('secret-name');

    ok(await ask(api, 'Which of them are late?', { page: '/invoices' }));
    expect(freeAnswers).toHaveBeenLastCalledWith(expect.objectContaining({ aboutRecord: undefined }));
  });

  it('does not tell who counts what the system holds', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await received(ctx, 7_731);
    const boss = await person(ctx, RoleName.ADMIN);
    const counter = await person(ctx, RoleName.WAREHOUSE_STAFF);
    const count = ok<{ id: string; items: Array<{ id: string }> }>(await counter.api.post('/api/v1/stocktakes').send({ shopId: ctx.shopId, approvalAssigneeId: boss.user.id, productIds: [ctx.productId], countType: 'PRODUCT' }));
    ok(await counter.api.post(`/api/v1/stocktakes/${count.id}/start`).send({}));
    ok(await counter.api.patch(`/api/v1/stocktakes/${count.id}/items/${count.items[0]!.id}`).send({ countedQty: 5 }));
    for (const { api } of [counter, boss]) {
      const told = await toldTo(api, { kind: 'stock-count', id: count.id });
      expect(told).toMatchObject({ state: 'In progress', linesCounted: 1, linesNotCounted: 0, rule: COUNT_IS_BLIND, lines: [{ counted: 5 }] });
      expect(Object.keys(told.lines![0]!).sort()).toEqual(['code', 'counted', 'name', 'unit']);
    }
    ok(await counter.api.post(`/api/v1/stocktakes/${count.id}/submit`).send({}));
    expect(await toldTo(boss.api, { kind: 'stock-count', id: count.id })).toMatchObject({ state: 'Pending approval', linesWithADifference: 1, lines: [{ counted: 5, onRecord: 7_731, difference: -7_726 }] });
  });
});
