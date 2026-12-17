import type { INestApplication } from '@nestjs/common';
import { CostingMethod, Prisma, RoleName, TransactionType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { TaskExecutorService, type TaskStepRunner } from '../src/modules/agent-platform/tasks/task-executor.service';
import type { RequestUser } from '../src/common/types/request-user';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { StockService } from '../src/modules/stock/stock.service';
import { StockValuationService } from '../src/modules/stock/stock-valuation.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Item = { id: string; productId: string; expectedQty: string | null; countedQty: string; countedAt: string | null; flag: string | null; recountRequired: boolean; approvalReason: string | null };
type Count = { id: string; status: string; approvalId: string | null; items: Item[]; history?: unknown[]; clashes?: { sessionId: string; productId: string }[] };

/** Stock counts from creation to the ledger: a count only ever adds its difference. */
describe('Stock counts (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const PASSWORD = 'E2eApprover@123';
  const system = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);

  const addUser = (shopId: string, tag: string, roleName: RoleName = RoleName.ADMIN) =>
    system(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: roleName } });
      return prisma.user.create({ data: { name: `Approver ${tag}`, email: `approver-${uniqueCode(tag).toLowerCase()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId, isActive: true } });
    });

  async function world() {
    const a = await seedWorkflowMasterData(app);
    const approver = await addUser(a.shopId, 'approver');
    const counter = authed(app, a.token);
    const boss = authed(app, (await login(app, approver.email, PASSWORD)).accessToken);
    return { a, approver, counter, boss };
  }
  type World = Awaited<ReturnType<typeof world>>;

  /** A second product in the fixture's shop. */
  const addProduct = (a: WorkflowContext) =>
    system(async () => {
      const code = uniqueCode('SC');
      const product = await prisma.product.create({ data: { companyId: a.companyId, productCode: code, description: code, uom: 'PCS', category: 'General', purchasePrice: 10, sellingPrice: 15 } });
      await prisma.productPlant.create({ data: { productId: product.id, shopId: a.shopId, isActive: true } });
      return product.id;
    });

  /** Stock moving outside the count, as a receipt or a sale would. */
  const move = (a: WorkflowContext, productId: string, qty: number) =>
    system(() =>
      prisma.$transaction(async (tx) => {
        const valuation = app.get(StockValuationService);
        const input = { type: TransactionType.ADJUSTMENT, ref: uniqueCode('MOVE'), date: new Date(), shopId: a.shopId, productId, qty: new Prisma.Decimal(Math.abs(qty)), method: CostingMethod.AVERAGE, userId: a.user.id, sourceType: 'TEST', sourceId: a.shopId, idempotencyKey: uniqueCode('KEY') };
        if (qty > 0) await valuation.postInflow(tx, { ...input, unitCost: new Prisma.Decimal(10) });
        else await valuation.postOutflow(tx, input);
      }),
    );

  const onHand = (a: WorkflowContext, productId: string) => system(async () => Number(await app.get(StockService).resolveBalance(prisma, a.shopId, productId)));

  const create = async (w: World, productIds: string[]) =>
    unwrap<Count>((await w.counter.post('/api/v1/stocktakes').send({ approvalAssigneeId: w.approver.id, productIds, countType: 'PRODUCT' }).expect(201)).body);

  const count = async (w: World, session: Count, productId: string, countedQty: number) => {
    const item = session.items.find((i) => i.productId === productId)!;
    return w.counter.patch(`/api/v1/stocktakes/${session.id}/items/${item.id}`).send({ countedQty });
  };

  const submit = async (w: World, id: string, body: object = {}) => unwrap<Count>((await w.counter.post(`/api/v1/stocktakes/${id}/submit`).send(body).expect(201)).body);
  const read = async (api: ReturnType<typeof authed>, id: string) => unwrap<Count>((await api.get(`/api/v1/stocktakes/${id}`).expect((r) => { if (r.status !== 200) throw new Error(JSON.stringify(r.body)); })).body);
  const reasonsFor = async (w: World, id: string) => (await read(w.boss, id)).items.filter((i) => Number(i.countedQty) !== Number(i.expectedQty)).map((i) => ({ itemId: i.id, reason: 'ENTRY_ERROR' }));

  it('refuses an approver from another organisation, the counter, and one who may not change stock', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    const other = await seedWorkflowMasterData(app);
    const outsider = await addUser(other.shopId, 'outsider');
    const viewer = await addUser(w.a.shopId, 'viewer', RoleName.VIEWER);
    for (const approvalAssigneeId of [outsider.id, w.a.user.id, viewer.id]) {
      await w.counter.post('/api/v1/stocktakes').send({ approvalAssigneeId, productIds: [w.a.productId] }).expect(400);
    }
    const listed = unwrap<{ id: string }[]>((await w.counter.get('/api/v1/stocktakes/approvers').expect(200)).body).map((u) => u.id);
    expect(listed).toContain(w.approver.id);
    expect(listed).not.toContain(viewer.id);
  });

  it('counts blind, keeps movements made after the count, and posts on approval', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    await move(w.a, w.a.productId, 92);
    const session = await create(w, [w.a.productId]);
    const saved = unwrap<Item>((await (await count(w, session, w.a.productId, 90))).body);
    expect(saved.expectedQty).toBeNull();
    expect((await read(w.counter, session.id)).items[0]!.expectedQty).toBeNull();
    expect(Number((await read(w.boss, session.id)).items[0]!.expectedQty)).toBe(92);

    await move(w.a, w.a.productId, -5); // sold after the count
    const submitted = await submit(w, session.id);
    expect(Number((await read(w.counter, session.id)).items[0]!.expectedQty)).toBe(92);

    await w.counter.post(`/api/v1/stocktakes/${session.id}/approve`).send({}).expect(400);
    // Every differing line needs a reason; without one nothing changes.
    await w.boss.post(`/api/v1/stocktakes/${session.id}/approve`).send({}).expect(400);
    expect((await read(w.boss, session.id)).status).toBe('PENDING_APPROVAL');
    const done = unwrap<Count>((await w.boss.post(`/api/v1/stocktakes/${session.id}/approve`).send({ reasons: await reasonsFor(w, session.id) }).expect(201)).body);
    expect(done.status).toBe('POSTED');
    expect(await onHand(w.a, w.a.productId)).toBe(85);
    // A following Post, as the installed phone app might send, changes nothing.
    await w.counter.post(`/api/v1/stocktakes/${session.id}/post`).expect(201);
    expect(await onHand(w.a, w.a.productId)).toBe(85);
    const audit = await system(() => prisma.auditLog.findFirst({ where: { action: 'APPROVE', entityId: submitted.approvalId! } }));
    expect(audit).not.toBeNull();
  });

  it('refuses to submit uncounted lines unless told to set them to zero; a note is not a count', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    const second = await addProduct(w.a);
    await move(w.a, w.a.productId, 4);
    await move(w.a, second, 6);
    const session = await create(w, [w.a.productId, second]);
    await (await count(w, session, w.a.productId, 4)).body;
    const other = session.items.find((i) => i.productId === second)!;
    await w.counter.patch(`/api/v1/stocktakes/${session.id}/items/${other.id}`).send({ notes: 'behind the rack' }).expect(200);
    await w.counter.post(`/api/v1/stocktakes/${session.id}/submit`).send({}).expect(400);
    expect(await onHand(w.a, second)).toBe(6);
    const submitted = await submit(w, session.id, { zeroUncounted: true });
    expect(submitted.status).toBe('PENDING_APPROVAL');
    expect(Number(submitted.items.find((i) => i.productId === second)!.countedQty)).toBe(0);
  });

  it('allows one count at a time per product, without stopping stock movements', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    const second = await addProduct(w.a);
    const first = await create(w, [w.a.productId]);
    await w.counter.post(`/api/v1/stocktakes/${first.id}/start`).send({}).expect(201);
    const draft = await create(w, [w.a.productId, second]);
    expect(draft.clashes).toHaveLength(1);
    const refused = await w.counter.post(`/api/v1/stocktakes/${draft.id}/start`).send({}).expect(409);
    expect(JSON.stringify(refused.body)).toContain('STOCK_COUNT_CLASH');
    expect((await read(w.counter, draft.id)).status).toBe('DRAFT');
    await move(w.a, w.a.productId, 3); // selling and receiving carry on
    const started = unwrap<Count>((await w.counter.post(`/api/v1/stocktakes/${draft.id}/start`).send({ excludeClashes: true }).expect(201)).body);
    expect(started.items.map((i) => i.productId)).toEqual([second]);
    // The owner moves the product not yet counted there into this count.
    const moved = unwrap<Count>((await w.counter.post(`/api/v1/stocktakes/${draft.id}/take-over`).send({ productIds: [w.a.productId] }).expect(201)).body);
    expect(moved.items).toHaveLength(2);
    expect((await read(w.counter, first.id)).items).toHaveLength(0);
    // Cancelling frees the products.
    await w.counter.post(`/api/v1/stocktakes/${draft.id}/cancel`).send({ reason: 'wrong shelf' }).expect(201);
    const again = await create(w, [w.a.productId]);
    expect(again.clashes).toHaveLength(0);
  });

  it('makes one approval request when Submit is pressed twice, and cancelling closes it', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    const session = await create(w, [w.a.productId]);
    await (await count(w, session, w.a.productId, 2)).body;
    const results = await Promise.all([1, 2].map(() => w.counter.post(`/api/v1/stocktakes/${session.id}/submit`).send({})));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const requests = () => system(() => prisma.approvalRequest.findMany({ where: { referenceId: session.id } }));
    expect(await requests()).toHaveLength(1);
    await w.counter.post(`/api/v1/stocktakes/${session.id}/cancel`).send({ reason: 'started by mistake' }).expect(201);
    expect((await requests())[0]!.status).toBe('REJECTED');
    await w.boss.post(`/api/v1/stocktakes/${session.id}/approve`).send({}).expect(400);
    expect(await onHand(w.a, w.a.productId)).toBe(0);
  });

  it('sends chosen lines back for a recount, keeping the earlier figures', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    const second = await addProduct(w.a);
    await move(w.a, w.a.productId, 10);
    await move(w.a, second, 10);
    const session = await create(w, [w.a.productId, second]);
    await (await count(w, session, w.a.productId, 7)).body;
    await (await count(w, session, second, 10)).body;
    await submit(w, session.id);
    const chosen = session.items.find((i) => i.productId === w.a.productId)!;
    await w.boss.post(`/api/v1/stocktakes/${session.id}/recount`).send({ itemIds: [chosen.id], reason: 'check the store room' }).expect(201);
    const back = await read(w.counter, session.id);
    expect(back.status).toBe('REJECTED');
    expect(back.history).toHaveLength(1);
    expect(back.items.find((i) => i.id === chosen.id)).toMatchObject({ recountRequired: true, countedAt: null });
    // Only the line sent back can change, and it must be counted before it is sent again.
    await (await count(w, session, second, 9)).body;
    expect(Number((await read(w.boss, session.id)).items.find((i) => i.productId === second)!.countedQty)).toBe(10);
    await w.counter.post(`/api/v1/stocktakes/${session.id}/submit`).send({}).expect(400);
    await (await count(w, session, w.a.productId, 9)).body;
    await submit(w, session.id);
    await w.boss.post(`/api/v1/stocktakes/${session.id}/approve`).send({ reasons: await reasonsFor(w, session.id) }).expect(201);
    expect(await onHand(w.a, w.a.productId)).toBe(9);
    expect(await onHand(w.a, second)).toBe(10);
  });

  it('is decided from the approvals inbox: rejected back to counting, then approved and posted once', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    await move(w.a, w.a.productId, 5);
    const session = await create(w, [w.a.productId]);
    await (await count(w, session, w.a.productId, 6)).body;
    let submitted = await submit(w, session.id);
    await w.boss.post(`/api/v1/approvals/${submitted.approvalId}/reject`).send({ rejectionReason: 'count again' }).expect(200);
    expect((await read(w.counter, session.id)).status).toBe('REJECTED');
    submitted = await submit(w, session.id);

    await w.boss.post(`/api/v1/approvals/${submitted.approvalId}/approve`).send({}).expect(400);
    const request = () => system(() => prisma.approvalRequest.findUniqueOrThrow({ where: { id: submitted.approvalId! } }));
    expect((await request()).status).toBe('PENDING');

    const lineReasons = await reasonsFor(w, session.id);
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => w.boss.post(`/api/v1/approvals/${submitted.approvalId}/approve`).send({ lineReasons })));
    // The usage guard can refuse a burst with 503 "request was not executed"; those are not decisions.
    const executed = results.filter((r) => !(r.status === 503 && JSON.stringify(r.body).includes('request was not executed')));
    expect(executed.filter((r) => r.status === 200)).toHaveLength(1);
    expect(executed.every((r) => [200, 400, 409].includes(r.status))).toBe(true);
    expect((await request()).status).toBe('APPROVED');
    expect((await read(w.boss, session.id)).status).toBe('POSTED');
    expect(await onHand(w.a, w.a.productId)).toBe(6);
  });

  it('does not post two counts that overlapped before holds existed', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    await move(w.a, w.a.productId, 7);
    const older = await create(w, [w.a.productId]);
    await (await count(w, older, w.a.productId, 5)).body;
    await submit(w, older.id);
    // A second count of the same product, as the previous release allowed: it holds nothing.
    const newer = await create(w, [w.a.productId]);
    await system(async () => {
      await prisma.stockCountItem.update({ where: { id: newer.items[0]!.id }, data: { countedQty: 5, expectedQty: 7, countedAt: new Date(), countedById: w.a.user.id } });
      const request = await prisma.approvalRequest.create({ data: { companyId: w.a.companyId, requestedBy: w.a.user.id, assignedTo: w.approver.id, approvalType: 'INVENTORY_ADJUSTMENT', referenceId: newer.id } });
      await prisma.stockCountSession.update({ where: { id: newer.id }, data: { status: 'PENDING_APPROVAL', approvalId: request.id } });
    });
    const refused = await w.boss.post(`/api/v1/stocktakes/${newer.id}/approve`).send({ reasons: await reasonsFor(w, newer.id) }).expect(409);
    expect(JSON.stringify(refused.body)).toContain('STOCK_COUNT_CLASH');
    await w.boss.post(`/api/v1/stocktakes/${older.id}/approve`).send({ reasons: await reasonsFor(w, older.id) }).expect(201);
    expect(await onHand(w.a, w.a.productId)).toBe(5);
    // With the older one posted and gone, the newer one still cannot take the same two off again.
    await w.boss.post(`/api/v1/stocktakes/${newer.id}/approve`).send({ reasons: await reasonsFor(w, newer.id) }).expect(409);
    expect(await onHand(w.a, w.a.productId)).toBe(5);
  });

  it('takes a WhatsApp photo count from the sheet to approval, and creates nothing when a product is taken', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    await move(w.a, w.a.productId, 8);
    const runners = (app.get(TaskExecutorService) as unknown as { runners: Map<string, TaskStepRunner> }).runners;
    const user = { id: w.a.user.id, companyId: w.a.companyId, shopId: w.a.shopId, role: RoleName.OWNER, permissions: ['shop:write'], tenantShopIds: [w.a.shopId] } as unknown as RequestUser;
    const draft = { reading: true, version: 1, action: 'stocktake', readingNumber: 7, shop: { id: w.a.shopId }, remarks: null, asks: [{ field: 'approver', chosen: { id: w.approver.id, label: 'Boss' } }], lines: [{ index: 1, name: 'Widget', productId: w.a.productId, quantity: 6, removed: false, isNew: false, doubts: [] }] };
    const run = (name: string, earlier: Record<string, unknown>) => system(() => runners.get(name)!.run(user, draft as never, { id: 't1' } as never, { order: 1 } as never, earlier));
    const made = (await run('reading.create_stocktake', {})) as { id: string; sessionNumber: string };
    await run('reading.submit_stocktake', { 'reading.create_stocktake': made });
    const session = await read(w.boss, made.id);
    expect(session.status).toBe('PENDING_APPROVAL');
    const counts = () => system(() => prisma.stockCountSession.count({ where: { shopId: w.a.shopId } }));
    const before = await counts();
    await expect(run('reading.create_stocktake', {})).rejects.toThrow(`already being counted in ${made.sessionNumber}`);
    expect(await counts()).toBe(before);
    await w.boss.post(`/api/v1/stocktakes/${made.id}/approve`).send({ reasons: await reasonsFor(w, made.id) }).expect(201);
    expect(await onHand(w.a, w.a.productId)).toBe(6);
  });

  it('flags large differences by the organisation’s own thresholds', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    await w.counter.put('/api/v1/stocktakes/settings').send({ largeUnits: 2, largePercent: 5, largeValue: 100000 }).expect(200);
    await move(w.a, w.a.productId, 20);
    const session = await create(w, [w.a.productId]);
    await (await count(w, session, w.a.productId, 18)).body;
    await submit(w, session.id);
    expect((await read(w.boss, session.id)).items[0]!.flag).toBe('LARGE');
  });
});
