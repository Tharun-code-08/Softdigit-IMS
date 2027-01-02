import type { INestApplication } from '@nestjs/common';
import { CostingMethod, Prisma, RoleName, TransactionType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { StockService } from '../src/modules/stock/stock.service';
import { StockValuationService } from '../src/modules/stock/stock-valuation.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Person = { id: string; api: Api };
type Item = { id: string; productId: string; expectedQty: string | null; countedQty: string; countedAt: string | null; notes: string | null; product: object };
type Count = { id: string; sessionNumber: string; status: string; items: Item[] };
type Line = { itemId: string; countedQty?: number; secondsAgo?: number; notes?: string; after?: string[] };
type Before = { countedQty: string; countedAt: string; countedById: string; countedBy: string | null };
type Answer = { status: string; lines: { itemId: string; end: string; message?: string; item?: Item; before?: Before }[] };

const PASSWORD = 'E2eUser@123';
const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;

/** Numbers that were counted without a signal arrive later, many at once, and are compared with the stock of the moment they were counted. */
describe('Counted numbers that arrive later (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);

  async function person(role: RoleName, shopId: string, name: string = role): Promise<Person> {
    const email = `cl-${role.toLowerCase()}-${randomUUID().slice(0, 8)}@e2e.local`;
    const { id } = await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({ data: { name, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId, isActive: true } });
    });
    return { id, api: authed(app, (await login(app, email, PASSWORD)).accessToken) };
  }

  /** Two people who count (Ravi of the warehouse and the owner), and an approver. */
  async function world() {
    const ctx: WorkflowContext = await seedWorkflowMasterData(app);
    const owner: Person = { id: ctx.user.id, api: authed(app, ctx.token) };
    const [ravi, boss] = [await person(RoleName.WAREHOUSE_STAFF, ctx.shopId, 'Ravi'), await person(RoleName.ADMIN, ctx.shopId)];
    const product = () =>
      asSystem(async () => {
        const code = `CL-${randomUUID().slice(0, 12).toUpperCase()}`;
        const { id } = await prisma.product.create({ data: { companyId: ctx.companyId, productCode: code, description: code, uom: 'PCS', category: 'General', purchasePrice: 10, sellingPrice: 15 } });
        await prisma.productPlant.create({ data: { productId: id, shopId: ctx.shopId, isActive: true } });
        return id;
      });
    /** Stock that came in or was sold so many seconds ago. */
    const move = (productId: string, qty: number, secondsAgo = 0) =>
      asSystem(async () => {
        const idempotencyKey = randomUUID();
        const input = { type: TransactionType.ADJUSTMENT, ref: `MOVE-${idempotencyKey.slice(0, 8)}`, date: new Date(), shopId: ctx.shopId, productId, qty: new Prisma.Decimal(Math.abs(qty)), method: CostingMethod.AVERAGE, userId: owner.id, idempotencyKey };
        await prisma.$transaction(async (tx) => {
          const valuation = app.get(StockValuationService);
          if (qty > 0) await valuation.postInflow(tx, { ...input, unitCost: new Prisma.Decimal(10) });
          else await valuation.postOutflow(tx, input);
        });
        await prisma.stockLedger.update({ where: { idempotencyKey }, data: { createdAt: ago(secondsAgo) } });
      });
    /** A count that was made two days ago and is being counted. */
    const count = async (productIds: string[], { isStarted = true } = {}) => {
      const made = ok<Count>(await owner.api.post('/api/v1/stocktakes').send({ approvalAssigneeId: boss.id, productIds, countType: 'PRODUCT' }));
      if (isStarted) ok(await owner.api.post(`/api/v1/stocktakes/${made.id}/start`).send({}));
      await asSystem(() => prisma.stockCountSession.update({ where: { id: made.id }, data: { createdAt: ago(2 * DAY) } }));
      const itemOf = (productId: string) => made.items.find((item) => item.productId === productId)!.id;
      return { ...made, itemOf };
    };
    const ask = (who: Person, id: string, lines: Line[]) => who.api.post(`/api/v1/stocktakes/${id}/lines`).send({ lines });
    const send = async (who: Person, id: string, lines: Line[]) => ok<Answer>(await ask(who, id, lines));
    const ends = (answer: Answer) => answer.lines.map(({ end }) => end);
    /** What the approver sees of each product: counted, and what the system held at that moment. */
    const figures = async (id: string) =>
      Object.fromEntries(ok<Count>(await boss.api.get(`/api/v1/stocktakes/${id}`)).items.map((item) => [item.productId, item.countedAt ? [Number(item.countedQty), Number(item.expectedQty)] : null]));
    const onHand = (productId: string) => asSystem(async () => Number(await app.get(StockService).resolveBalance(prisma, ctx.shopId, productId)));
    return { ctx, owner, ravi, boss, product, move, count, ask, send, ends, figures, onHand };
  }

  it('makes no difference of a sale after the count, nor of a receipt that the person made before it and sent later', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, ravi, boss, product, move, count, send, ends, figures, onHand } = await world();
    const [sold, received, late] = [await product(), await product(), await product()];
    await move(sold, 100, DAY);
    await move(late, 10, DAY);
    const session = await count([sold, received, late]);

    // Counted an hour ago: 100. Five were sold since.
    await move(sold, -5, HOUR / 2);
    // 24 came in before the count, without a signal. The receipt reaches the server now, and then the number.
    const receipt = ok<{ id: string }>(
      await ravi.api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Sri Traders', items: [grLineItem({ productId: received, storageLocationId: ctx.storageLocationId, quantity: 24, purchaseRate: 10 })] }),
    );
    ok(await ravi.api.post(`/api/v1/goods-receipts/${receipt.id}/post`));
    const answer = await send(ravi, session.id, [
      { itemId: session.itemOf(sold), countedQty: 100, secondsAgo: HOUR },
      { itemId: session.itemOf(received), countedQty: 24, secondsAgo: HOUR, after: [receipt.id] },
      { itemId: session.itemOf(late), countedQty: 9, secondsAgo: HOUR, notes: 'one is torn' },
    ]);
    expect(answer.status).toBe('COUNTING');
    expect(ends(answer)).toEqual(['saved', 'saved', 'saved']);
    // The answer stays blind, and carries no more of a product than the pages show.
    for (const { item } of answer.lines) {
      expect(item!.expectedQty).toBeNull();
      expect(Object.keys(item!.product).sort()).toEqual(['description', 'id', 'isSerialised', 'productCode', 'uom']);
    }
    expect(answer.lines[2].item!.notes).toBe('one is torn');
    expect(await figures(session.id)).toEqual({ [sold]: [100, 100], [received]: [24, 24], [late]: [9, 10] });
    const audit = await asSystem(() => prisma.auditLog.findFirst({ where: { entityId: session.id, userId: ravi.id }, orderBy: { createdAt: 'desc' } }));
    expect(audit?.newValues).toMatchObject({ lateNumbers: 3 });

    ok(await ravi.api.post(`/api/v1/stocktakes/${session.id}/submit`).send({}));
    ok(await boss.api.post(`/api/v1/stocktakes/${session.id}/approve`).send({ reasons: [{ itemId: session.itemOf(late), reason: 'DAMAGE' }] }));
    expect([await onHand(sold), await onHand(received), await onHand(late)]).toEqual([95, 24, 9]);
  });

  it('takes only the own, posted documents of this shop as made before the count', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, owner, ravi, product, count, send, figures } = await world();
    const other = ok<{ id: string }>(
      await owner.api.post('/api/v1/shops').send({ shopNumber: `C${randomUUID().slice(0, 8)}`, shopName: 'Second', address: 'B Street', contactPerson: 'Lead', mobile: '+919000000009', email: `cl-${randomUUID().slice(0, 8)}@e2e.local` }),
    );
    const place = ok<{ id: string }>(await owner.api.post('/api/v1/storage-locations').send({ shopId: other.id, code: 'SHELF', name: 'Shelf' })).id;
    const [rice, dal, salt] = [await product(), await product(), await product()];
    await asSystem(() => prisma.productPlant.create({ data: { productId: salt, shopId: other.id, isActive: true } }));
    const receive = async (who: Person, productId: string, { isPosted = true, shopId = ctx.shopId, storageLocationId = ctx.storageLocationId } = {}) => {
      const { id } = ok<{ id: string }>(await who.api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId, supplierName: 'Sri Traders', items: [grLineItem({ productId, storageLocationId, quantity: 7, purchaseRate: 10 })] }));
      if (isPosted) ok(await who.api.post(`/api/v1/goods-receipts/${id}/post`));
      return id;
    };
    const session = await count([rice, dal, salt]);
    const [ofOwner, draft, elsewhere] = [await receive(owner, rice), await receive(ravi, dal, { isPosted: false }), await receive(owner, salt, { shopId: other.id, storageLocationId: place })];
    await send(ravi, session.id, [
      { itemId: session.itemOf(rice), countedQty: 7, secondsAgo: HOUR, after: [ofOwner] },
      { itemId: session.itemOf(dal), countedQty: 7, secondsAgo: HOUR, after: [draft, randomUUID()] },
    ]);
    await send(owner, session.id, [{ itemId: session.itemOf(salt), countedQty: 7, secondsAgo: HOUR, after: [elsewhere] }]);
    expect(await figures(session.id)).toEqual({ [rice]: [7, 0], [dal]: [7, 0], [salt]: [7, 0] });
  });

  it('keeps the later number of somebody else, always takes the last one of the same person, and changes nothing when it is sent twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const { owner, ravi, product, move, count, send, figures } = await world();
    const rice = await product();
    await move(rice, 20, DAY);
    const session = await count([rice]);
    const number = (countedQty: number, secondsAgo = 0): Line[] => [{ itemId: session.itemOf(rice), countedQty, secondsAgo }];

    expect((await send(ravi, session.id, number(22))).lines[0]).not.toHaveProperty('before');
    // The owner counted half an hour before Ravi, and it arrives after his.
    const older = await send(owner, session.id, number(24, 30 * MINUTE));
    expect(older.lines[0]).toMatchObject({ end: 'older', message: 'Counted again later by Ravi: 22', item: { countedQty: '22' } });
    expect(await figures(session.id)).toEqual({ [rice]: [22, 20] });

    // A slow link: what Ravi typed first arrives with a later moment than his correction. The correction counts.
    for (let sending = 0; sending < 2; sending += 1) {
      expect((await send(ravi, session.id, number(25, 5 * MINUTE))).lines[0].end).toBe('saved');
      expect(await figures(session.id)).toEqual({ [rice]: [25, 20] });
    }
    // Later than that number of his, the owner's counts, and the answer says whose it has taken the place of.
    const later = await send(owner, session.id, number(23, 2 * MINUTE));
    expect(later.lines[0]).toMatchObject({ end: 'saved', before: { countedQty: '25', countedById: ravi.id, countedBy: 'Ravi' } });
    // A note takes the place of no number.
    expect((await send(ravi, session.id, [{ itemId: session.itemOf(rice), notes: 'torn' }])).lines[0]).not.toHaveProperty('before');
    expect(await figures(session.id)).toEqual({ [rice]: [23, 20] });

    // Two at once: whoever comes second hears of the first, whichever of the two counts.
    const atOnce = await Promise.all([send(owner, session.id, number(31)), send(ravi, session.id, number(32))]);
    expect(atOnce.filter(({ lines: [line] }) => line.end === 'older' || ['31', '32'].includes(line.before?.countedQty ?? ''))).toHaveLength(1);
  });

  it('answers each line for itself: one bad line does not stop the others', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, owner, ravi, product, count, ask, send, ends, figures } = await world();
    const [rice, dal, salt, tea] = [await product(), await product(), await product(), await product()];
    const session = await count([rice, dal, salt, tea], { isStarted: false });
    const answer = await send(ravi, session.id, [
      { itemId: session.itemOf(rice), countedQty: 1, secondsAgo: HOUR },
      { itemId: session.itemOf(rice), countedQty: 3, secondsAgo: HOUR },
      { itemId: randomUUID(), countedQty: 1 },
      { itemId: session.itemOf(dal), countedQty: 1.2345 },
      { itemId: session.itemOf(salt), countedQty: 2, secondsAgo: 8 * DAY },
      { itemId: session.itemOf(tea), countedQty: 4 },
    ]);
    // The first line that is saved starts the count. A line that is given twice counts as it stands last.
    expect(answer.status).toBe('COUNTING');
    expect(ends(answer)).toEqual(['saved', 'gone', 'refused', 'again', 'saved']);
    expect(answer.lines[2].message).toBe('A quantity can have at most 3 decimals');
    expect(await figures(session.id)).toEqual({ [rice]: [3, 0], [dal]: null, [salt]: null, [tea]: [4, 0] });

    // A field that is sent as null is as if it were not sent.
    const empty = [{ itemId: session.itemOf(dal), countedQty: null }, { itemId: session.itemOf(salt), countedQty: null, notes: 'in the cellar' }, { itemId: session.itemOf(rice), countedQty: 5, secondsAgo: HOUR, after: null }];
    expect(ends(await send(ravi, session.id, empty as unknown as Line[]))).toEqual(['refused', 'saved', 'saved']);
    expect(await figures(session.id)).toEqual({ [rice]: [5, 0], [dal]: null, [salt]: null, [tea]: [4, 0] });

    const many = Array.from({ length: 201 }, () => ({ itemId: session.itemOf(rice), countedQty: 1 }));
    expect((await ask(ravi, session.id, many)).status).toBe(400);
    expect((await ask(ravi, session.id, [])).status).toBe(400);

    // Moved to another count meanwhile.
    const second = ok<Count>(await owner.api.post('/api/v1/stocktakes').send({ approvalAssigneeId: (await person(RoleName.ADMIN, ctx.shopId)).id, productIds: [salt, tea], countType: 'PRODUCT' }));
    const clash = await ask(ravi, second.id, [{ itemId: second.items.find(({ productId }) => productId === tea)!.id, countedQty: 1, secondsAgo: HOUR }]);
    expect([clash.status, JSON.stringify(clash.body).includes('STOCK_COUNT_CLASH')]).toEqual([409, true]);
    ok(await owner.api.post(`/api/v1/stocktakes/${second.id}/take-over`).send({ productIds: [salt] }));
    expect(ends(await send(ravi, session.id, [{ itemId: session.itemOf(salt), countedQty: 2 }]))).toEqual(['gone']);
  });

  it('takes only lines that were sent back, counted after that, and nothing once the count is closed', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ravi, boss, owner, product, count, ask, send, ends } = await world();
    const [rice, dal] = [await product(), await product()];
    const session = await count([rice, dal]);
    const both = (countedQty: number, secondsAgo = 0): Line[] => [rice, dal].map((productId) => ({ itemId: session.itemOf(productId), countedQty, secondsAgo }));
    expect(ends(await send(ravi, session.id, both(5)))).toEqual(['saved', 'saved']);
    ok(await ravi.api.post(`/api/v1/stocktakes/${session.id}/submit`).send({}));

    const closed = await ask(ravi, session.id, both(6));
    expect(closed.status).toBe(409);
    expect(closed.body.error).toMatchObject({ code: 'COUNT_CLOSED', details: { status: 'PENDING_APPROVAL' } });

    ok(await boss.api.post(`/api/v1/stocktakes/${session.id}/recount`).send({ itemIds: [session.itemOf(rice)], reason: 'look behind the rack' }));
    expect(ends(await send(ravi, session.id, both(6, HOUR)))).toEqual(['again', 'refused']);
    expect(ends(await send(ravi, session.id, both(6)))).toEqual(['saved', 'refused']);

    ok(await owner.api.post(`/api/v1/stocktakes/${session.id}/cancel`).send({ reason: 'wrong shelf' }));
    expect((await ask(ravi, session.id, both(7))).body.error).toMatchObject({ code: 'COUNT_CLOSED', details: { status: 'CANCELLED' } });
  });

  it('takes a number in the same second as a sale, and both stand', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ravi, product, move, count, send, ends, figures, onHand } = await world();
    const rice = await product();
    await move(rice, 10, DAY);
    const session = await count([rice]);
    const [answer] = await Promise.all([send(ravi, session.id, [{ itemId: session.itemOf(rice), countedQty: 10 }]), move(rice, -1)]);
    expect(ends(answer)).toEqual(['saved']);
    expect(await onHand(rice)).toBe(9);
    const [counted, held] = (await figures(session.id))[rice]!;
    expect(counted).toBe(10);
    expect([9, 10]).toContain(held);
  });

  it('is for who may count in that shop, and lists them with the person who asks first', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, owner, ravi, boss, product, count, ask } = await world();
    const second = ok<{ id: string }>(
      await owner.api.post('/api/v1/shops').send({ shopNumber: `D${randomUUID().slice(0, 8)}`, shopName: 'Second', address: 'B Street', contactPerson: 'Lead', mobile: '+919000000010', email: `cl-${randomUUID().slice(0, 8)}@e2e.local` }),
    );
    const [viewer, far, given, smaller] = [
      await person(RoleName.VIEWER, ctx.shopId), await person(RoleName.WAREHOUSE_STAFF, second.id), await person(RoleName.WAREHOUSE_STAFF, second.id), await person(RoleName.WAREHOUSE_STAFF, second.id),
    ];
    await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } });
      // Both were given the shop. One of them may only look there.
      await prisma.userShopAccess.createMany({ data: [{ userId: given.id, companyId: ctx.companyId, shopId: ctx.shopId }, { userId: smaller.id, companyId: ctx.companyId, shopId: ctx.shopId, roleId }] });
    });
    const stranger = authed(app, (await seedWorkflowMasterData(app)).token);

    const counters = async (api: Api) => ok<{ id: string; name: string; role: string }[]>(await api.get(`/api/v1/stocktakes/counters?shop_id=${ctx.shopId}`));
    const listed = await counters(ravi.api);
    expect(listed[0]).toEqual({ id: ravi.id, name: 'Ravi', role: 'WAREHOUSE_STAFF' });
    expect(listed.map(({ id }) => id).sort()).toEqual([ravi.id, owner.id, boss.id, given.id].sort());
    expect((await counters(owner.api))[0].id).toBe(owner.id);

    const rice = await product();
    const session = await count([rice]);
    const line = [{ itemId: session.itemOf(rice), countedQty: 1 }];
    for (const who of [viewer, far, smaller]) expect([403, 403]).toEqual([(await ask(who, session.id, line)).status, (await who.api.get(`/api/v1/stocktakes/counters?shop_id=${ctx.shopId}`)).status]);
    expect((await ask(boss, session.id, line)).status).toBe(400);
    expect([403, 404]).toContain((await stranger.post(`/api/v1/stocktakes/${session.id}/lines`).send({ lines: line })).status);
    expect((await stranger.get(`/api/v1/stocktakes/counters?shop_id=${ctx.shopId}`)).status).toBe(403);
    expect((await ask(given, session.id, line)).status).toBe(201);
  });
});
