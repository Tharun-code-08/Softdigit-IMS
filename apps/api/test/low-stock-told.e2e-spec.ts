import type { INestApplication } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { OutboxService } from '../src/common/event-platform/outbox.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { receive } from './helpers/report-fixture';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Row = { id: string };
type Told = { product: string; stock: number; document: string; critical: boolean };

const PASSWORD = 'E2eUser@123';
const PRICE = 15;
const LOW_STOCK = 'stock.fell-below-minimum';

/** A product that falls to its minimum is told once, to who looks after the shop, whatever took it out. */
describe('Low stock is told when it happens (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (app) await app.close();
  });

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  async function person(role: RoleName, shopId: string): Promise<{ id: string; api: Api }> {
    const email = `low-${role.toLowerCase()}-${randomUUID().slice(0, 8)}@e2e.local`;
    const { id } = await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({ data: { name: role, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId, isActive: true } });
    });
    return { id, api: authed(app, (await login(app, email, PASSWORD)).accessToken) };
  }

  async function company() {
    const ctx: WorkflowContext = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { shopName } = await asSystem(() => prisma.shop.findUniqueOrThrow({ where: { id: ctx.shopId }, select: { shopName: true } }));
    /** A product of the shop with this much in stock. */
    const product = async (name: string, openingStock: number, minStockLevel: number) => {
      const productCode = `LOW-${randomUUID().slice(0, 12).toUpperCase()}`;
      return ok<Row>(
        await api.post('/api/v1/products').send({ productCode, description: name, uom: 'PCS', category: 'e2e', purchasePrice: 10, sellingPrice: PRICE, gstRate: 0, plants: [{ shopId: ctx.shopId, openingStock, minStockLevel }] }),
      ).id;
    };
    const askToSell = (as: Api, productId: string, quantity: number, idempotencyKey: string = randomUUID()) =>
      as.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines: [{ productId, quantity }], payments: [{ method: 'CASH', amount: PRICE * quantity }], idempotencyKey });
    /** What was told of these products, in the order it happened. */
    const told = async (): Promise<Told[]> => {
      const events = await asSystem(() => prisma.outboxEvent.findMany({ where: { companyId: ctx.companyId, eventType: LOW_STOCK }, orderBy: { createdAt: 'asc' } }));
      return events.map(({ payload }) => {
        const { productName, currentStock, critical, document } = payload as { productName: string; currentStock: number; critical: boolean; document: { type: string; number: string } };
        return { product: productName, stock: currentStock, critical, document: document.type };
      });
    };
    /** The notices of this company, once what waits is published. */
    const notices = async () => {
      await settleRelay(app, ctx.companyId);
      return asSystem(() => prisma.notification.findMany({ where: { companyId: ctx.companyId, type: { in: ['LOW_STOCK', 'CRITICAL_STOCK'] } }, orderBy: { createdAt: 'asc' } }));
    };
    const onHand = (productId: string) => asSystem(async () => Number((await prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shopId, productId } } })).currentStock));
    return { ctx, api, shopName, product, askToSell, told, notices, onHand };
  }

  it('tells the owner and the manager of the shop once when a sale crosses the minimum, and nobody at the next sale', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, shopName, product, askToSell, told, notices } = await company();
    const other = ok<Row>(
      await api.post('/api/v1/shops').send({ shopNumber: `L${randomUUID().slice(0, 8)}`, shopName: 'Second', address: 'B Street', contactPerson: 'Lead', mobile: '+919000000005', email: `low-${randomUUID().slice(0, 8)}@e2e.local` }),
    );
    const [cashier, manager] = [await person(RoleName.ADMIN, ctx.shopId), await person(RoleName.INVENTORY_MANAGER, ctx.shopId)];
    for (const [role, shopId] of [[RoleName.INVENTORY_MANAGER, other.id], [RoleName.SALES, ctx.shopId], [RoleName.WAREHOUSE_STAFF, ctx.shopId]] as const) await person(role, shopId);
    const stranger = await seedWorkflowMasterData(app);
    const rice = await product('Basmati rice', 11, 10);

    // 11 less 2, sent twice with one key: one sale, and one event.
    const key = randomUUID();
    ok(await askToSell(cashier.api, rice, 2, key));
    ok(await askToSell(cashier.api, rice, 2, key));
    expect(await told()).toEqual([{ product: 'Basmati rice', stock: 9, critical: false, document: 'POS_SALE' }]);
    const first = await notices();
    expect(first.map((notice) => notice.userId).sort()).toEqual([ctx.user.id, manager.id].sort());
    for (const notice of first) {
      expect(notice).toMatchObject({ type: 'LOW_STOCK', title: 'Low stock', message: `Basmati rice: 9 pcs left in ${shopName}, minimum 10.`, referenceType: 'product', referenceId: rice, deepLink: `/products/${rice}` });
    }

    ok(await askToSell(cashier.api, rice, 1));
    expect(await told()).toHaveLength(1);
    expect(await notices()).toHaveLength(2);
    expect(await asSystem(() => prisma.notification.count({ where: { companyId: stranger.companyId, type: 'LOW_STOCK' } }))).toBe(0);
  });

  it('tells it of issues, transfers, damage, returns to a supplier, deliveries and batches written off', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, product, told } = await company();
    const second = ok<Row>(
      await api.post('/api/v1/shops').send({ shopNumber: `F${randomUUID().slice(0, 8)}`, shopName: 'Second', address: 'B Street', contactPerson: 'Lead', mobile: '+919000000007', email: `low-${randomUUID().slice(0, 8)}@e2e.local` }),
    );
    const post = async (path: string, body: object, step = 'post') => {
      const made = ok<Row>(await api.post(`/api/v1/${path}`).send(body));
      ok(await api.post(`/api/v1/${path}/${made.id}/${step}`).send({}));
      return made.id;
    };
    const day = todayDateString();
    const line = (productId: string) => ({ productId, quantity: 2, uom: 'PCS' });

    await post('goods-issues', { giDate: day, shopId: ctx.shopId, issueType: 'Production', items: [line(await product('Issued', 6, 5))] });
    await post('stock-transfers', { transferDate: day, fromShopId: ctx.shopId, toShopId: second.id, items: [line(await product('Moved', 6, 5))] });
    await post('damaged-stock', { damageDate: day, shopId: ctx.shopId, productId: await product('Broken', 6, 5), damagedQuantity: 2, reason: 'broken' });

    const ordered = await product('Delivered', 6, 5);
    const order = await post('sales-orders', { shopId: ctx.shopId, orderDate: day, customerId: ctx.customerId, items: [{ ...line(ordered), unitPrice: PRICE, taxRate: 0 }] }, 'confirm');
    const { items } = ok<{ items: Row[] }>(await api.get(`/api/v1/sales-orders/${order}`));
    ok(await api.post(`/api/v1/sales-orders/${order}/items/${items[0].id}/fulfill`).send({ quantity: 2 }));

    const back = await product('Sent back', 0, 5);
    // Goods go back to a supplier of the list, who is told by email.
    const { supplierName } = ok<{ supplierName: string }>(await api.get(`/api/v1/suppliers/${ctx.supplierId}`));
    const receipt = ok<{ id: string; items: Row[] }>(await api.get(`/api/v1/goods-receipts/${await receive(app, ctx, back, 6, 10, supplierName)}`));
    const ret = ok<Row>(await api.post('/api/v1/returns/supplier').send({ goodsReceiptId: receipt.id, items: [{ goodsReceiptItemId: receipt.items[0].id, returnQty: 2, reasonCode: 'DAMAGED' }] }));
    ok(await api.post(`/api/v1/returns/supplier/${ret.id}/submit`));
    ok(await api.post(`/api/v1/returns/supplier/${ret.id}/acknowledge`));

    const batch = await product('Batch', 0, 5);
    const ofBatch = ok<Row>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Report Supplier',
        items: [{ ...grLineItem({ productId: batch, storageLocationId: ctx.storageLocationId, quantity: 6, purchaseRate: 10 }), batchNumber: 'B-1' }],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${ofBatch.id}/post`));
    const lot = await asSystem(() => prisma.inventoryLot.findFirstOrThrow({ where: { productId: batch } }));
    ok(await api.post(`/api/v1/inventory-lots/${lot.id}/scrap`).send({ reason: 'spoilt' }));

    const low = (name: string, document: string) => ({ product: name, stock: 4, critical: false, document });
    expect(await told()).toEqual([
      low('Issued', 'GOODS_ISSUE'), low('Moved', 'STOCK_TRANSFER'), low('Broken', 'DAMAGED_STOCK'), low('Delivered', 'SALES_ORDER'), low('Sent back', 'SUPPLIER_RETURN'),
      { product: 'Batch', stock: 0, critical: true, document: 'INVENTORY_LOT' },
    ]);
  });

  it('tells a count with many losses in one notice that opens the list of the shop, and one event for each product', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, shopName, product, told, notices } = await company();
    const approver = await person(RoleName.ADMIN, ctx.shopId);
    const names = ['Atta', 'Besan', 'Chana', 'Dal', 'Elaichi'];
    const ids: string[] = [];
    for (const name of names) ids.push(await product(name, 6, 5));
    const count = ok<{ id: string; sessionNumber: string; items: { id: string }[] }>(await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: ids, countType: 'PRODUCT' }));
    for (const item of count.items) ok(await api.patch(`/api/v1/stocktakes/${count.id}/items/${item.id}`).send({ countedQty: 2 }));
    ok(await api.post(`/api/v1/stocktakes/${count.id}/submit`).send({}));
    ok(await approver.api.post(`/api/v1/stocktakes/${count.id}/approve`).send({ reasons: count.items.map(({ id }) => ({ itemId: id, reason: 'THEFT_OR_LOSS' })) }));

    expect((await told()).map(({ product: name, stock, document }) => [name, stock, document]).sort()).toEqual(names.map((name) => [name, 2, 'STOCKTAKE']));
    const made = await notices();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({
      userId: ctx.user.id, title: 'Low stock', message: `Atta and 4 more products are at or below their minimum in ${shopName} (${count.sessionNumber}).`,
      referenceId: ids[0], deepLink: `/reports?tab=low-stock&shopId=${ctx.shopId}`,
    });
  });

  it('lets exactly one of two sales at the same moment tell it', async () => {
    if (!E2E_DB_ENABLED) return;
    const { api, product, askToSell, told, onHand } = await company();
    const tea = await product('Tea', 12, 10);
    const sales = await Promise.all([askToSell(api, tea, 1), askToSell(api, tea, 1)]);
    const sold = sales.filter((sale) => sale.status < 300).length;
    // A busy test machine can refuse one of them: then the second is sent now.
    for (let n = sold; n < 2; n += 1) ok(await askToSell(api, tea, 1));
    expect(await onHand(tea)).toBe(10);
    expect(await told()).toEqual([{ product: 'Tea', stock: 10, critical: false, document: 'POS_SALE' }]);
  });

  it('never stops a sale: when telling fails in the database, the sale stands and nothing is told', async () => {
    if (!E2E_DB_ENABLED) return;
    const { api, product, askToSell, told, onHand } = await company();
    const salt = await product('Salt', 11, 10);
    const outbox = app.get(OutboxService);
    const emit = outbox.emit.bind(outbox);
    jest.spyOn(outbox, 'emit').mockImplementation(async (tx, event) => {
      // A statement that fails would spoil everything after it in the same transaction.
      if (event.eventType === LOW_STOCK) await tx.$queryRaw(Prisma.sql`SELECT 1 / 0 AS nothing`);
      return emit(tx, event);
    });
    ok(await askToSell(api, salt, 2));
    expect(await onHand(salt)).toBe(9);
    expect(await told()).toEqual([]);
  });
});
