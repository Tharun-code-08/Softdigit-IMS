import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { encodePoRemarks } from '../src/common/pdf/po-remarks';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ToolRegistry } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { LinkService } from '../src/modules/agent-platform/link/link.service';
import { MaterialRequestReorderProcessor } from '../src/modules/material-requests/material-request-reorder.jobs';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Order = { id: string; lifecycleStatus: string; receiptProgress: { productCode: string; orderedQty: number; receivedQty: number; remainingQty: number }[] };
type Receipt = { id: string; items: { id: string }[] };
type LowRow = {
  product_id: string; shop_id: string; reorder_qty: string | null; on_order: string; on_draft_order: string; requested: string;
  last_supplier: { id: string | null; name: string } | null; last_rate: string | null;
};
type Run = { requests: { id: string; lines: number }[]; checked: number; skippedOpen: number };

/**
 * What is ordered and still to come is one figure: on the order, in the list, on the dashboard, for a receipt, in the
 * stock reports and for the reorder check. The sum exists in code and in SQL (common/purchasing), and here both answer.
 */
describe('Orders and goods on the way (e2e)', () => {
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

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  async function person(role: RoleName, shopId: string): Promise<Api> {
    const email = `${uniqueCode(role).toLowerCase()}@e2e.local`;
    await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      await prisma.user.create({ data: { name: role, email, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId, shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, 'E2eUser@123')).accessToken);
  }

  /** A company whose one product has no stock, a minimum of 10 and a reorder quantity of 24. */
  async function company() {
    const ctx: WorkflowContext = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { productCode } = await asSystem(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId }, select: { productCode: true } }));
    const { supplierName } = ok<{ supplierName: string }>(await api.get(`/api/v1/suppliers/${ctx.supplierId}`));
    await asSystem(() => prisma.productPlant.update({ where: { productId_shopId: { productId: ctx.productId, shopId: ctx.shopId } }, data: { minStockLevel: 10, reorderQty: 24 } }));

    const order = async (quantities: number[], { confirmed = true, rate = 11, ...more }: { confirmed?: boolean; rate?: number; [field: string]: unknown } = {}) => {
      const { id } = ok<Order>(
        await api.post('/api/v1/purchase-orders').send({
          poDate: todayDateString(), shopId: ctx.shopId, supplier: supplierName, supplierId: ctx.supplierId, items: quantities.map((orderQty) => ({ productId: ctx.productId, orderQty, rate })), ...more,
        }),
      );
      if (confirmed) ok(await api.post(`/api/v1/purchase-orders/${id}/confirm`));
      return id;
    };
    const askToReceive = (purchaseOrderId: string, quantity: number, key: string = randomUUID(), purchaseRate = 11) =>
      api.post('/api/v1/goods-receipts').set('x-idempotency-key', key).send({
        grDate: todayDateString(), shopId: ctx.shopId, purchaseOrderId, supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate })],
      });
    const receive = async (purchaseOrderId: string, quantity: number, purchaseRate?: number) => {
      const receipt = ok<Receipt>(await askToReceive(purchaseOrderId, quantity, undefined, purchaseRate));
      ok(await api.post(`/api/v1/goods-receipts/${receipt.id}/post`));
      return receipt;
    };
    const detail = async (id: string) => ok<Order>(await api.get(`/api/v1/purchase-orders/${id}`));
    /** The state the page of the order says, after checking that the list, its filters and the dashboard say the same. */
    const stateOf = async (id: string) => {
      const listed = async (lifecycle: string) => {
        const res = await api.get('/api/v1/purchase-orders').query({ shop_id: ctx.shopId, lifecycle, limit: 100 }).expect(200);
        return { ids: unwrap<Order[]>(res.body).map((po) => po.id), total: (res.body as { meta: { total: number } }).meta.total };
      };
      const { lifecycleStatus } = await detail(id);
      for (const state of ['CONFIRMED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED']) {
        expect({ state, listed: (await listed(state)).ids.includes(id) }).toEqual({ state, listed: state === lifecycleStatus });
      }
      const toReceive = await listed('TO_RECEIVE');
      expect(toReceive.ids.includes(id)).toBe(lifecycleStatus !== 'FULLY_RECEIVED');
      const { kpiContext } = ok<{ kpiContext: { pendingPurchaseOrders: number } }>(await api.get('/api/v1/dashboard/summary').query({ shop_id: ctx.shopId }));
      expect(kpiContext.pendingPurchaseOrders).toBe(toReceive.total);
      return lifecycleStatus;
    };
    /** "Open PO Value" of the reports. */
    const openValue = async () =>
      ok<{ kpis: { key: string; value: number }[] }>(await api.get('/api/v1/reports/executive-summary').query({ shop_id: ctx.shopId })).kpis.find(({ key }) => key === 'open_po_value')!.value;
    const lowStock = async (query: Record<string, string> = {}, as: Api = api) =>
      ok<{ rows: LowRow[] }>(await as.get('/api/v1/reports/low-stock').query({ page: 1, limit: 25, ...query })).rows;
    const figures = (row: LowRow) => ({ reorder: Number(row.reorder_qty), onOrder: Number(row.on_order), onDraft: Number(row.on_draft_order), requested: Number(row.requested) });
    const checkStock = async (as: Api = api) => ok<Run>(await as.post(`/api/v1/material-requests/reorder-check?shop_id=${ctx.shopId}`));
    return { ctx, api, productCode, supplierName, order, askToReceive, receive, detail, stateOf, openValue, lowStock, figures, checkStock };
  }

  it('counts one product on two lines once, and says what is still to come on each line', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, order, askToReceive, receive, detail, stateOf } = await company();
    const po = await order([10, 5]);
    expect(await stateOf(po)).toBe('CONFIRMED');
    // A draft waits for its confirmation and not for goods.
    const draft = await order([1], { confirmed: false });
    expect((await detail(draft)).lifecycleStatus).toBe('DRAFT');

    await receive(po, 12);
    expect(await stateOf(po)).toBe('PARTIALLY_RECEIVED');
    const rows = (await detail(po)).receiptProgress.map((row) => [row.orderedQty, row.receivedQty, row.remainingQty]);
    expect(rows).toEqual([[10, 12, 0], [5, 12, 3]]);

    // More than that is refused, and the refusal names the product as people know it.
    const refused = await askToReceive(po, 4);
    expect(refused.status).toBe(400);
    const words = JSON.stringify(refused.body);
    expect(words).toMatch(/exceeds PO quantity for product [^"]*Remaining qty: 3/);
    expect(words).not.toContain(ctx.productId);

    await receive(po, 3);
    expect(await stateOf(po)).toBe('FULLY_RECEIVED');
  });

  /** What the chat drafts for the owner of a company, and the yes to it. */
  async function chatOf({ companyId, token, user }: WorkflowContext) {
    const api = authed(app, token);
    const waiting = async () => ok<{ draft: { id: string } | null }>(await api.get('/api/v1/assistant/draft')).draft;
    await waiting();
    const link = await asSystem(() => prisma.userChannelLink.findFirstOrThrow({ where: { userId: user.id, channel: 'IN_APP' } }));
    const { id: conversationId } = await asSystem(() => prisma.conversation.findFirstOrThrow({ where: { userChannelLinkId: link.id } }));
    const asked = (await app.get(LinkService).buildRequestUser(link))!;
    return {
      ask: (tool: string, input: Record<string, unknown>) =>
        TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => (await app.get(ToolRegistry).get(tool)!.handler({ user: asked, companyId, conversationId }, input)) as { summary?: string; clarify?: string }),
      approve: async () => ok<{ status: string; reply: string }>(await api.post(`/api/v1/assistant/drafts/${(await waiting())!.id}/approve`)),
    };
  }

  it('receives from the chat what is left on each line, at its own price', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, order, receive, detail, stateOf, openValue } = await company();
    const chat = await chatOf(ctx);
    const { code } = await asSystem(() => prisma.storageLocation.findUniqueOrThrow({ where: { id: ctx.storageLocationId }, select: { code: true } }));
    const po = await order([], { items: [[10, 11], [5, 9]].map(([orderQty, rate]) => ({ productId: ctx.productId, orderQty, rate })) });
    expect(await openValue()).toBe(155);
    await receive(po, 12);
    // 3 of the second line, at the price of that line.
    expect(await openValue()).toBe(27);

    expect((await chat.ask('receive_purchase_order', { po_id: po, storage_location: code })).clarify).toBeUndefined();
    expect(await chat.approve()).toMatchObject({ status: 'COMPLETED' });
    const made = await asSystem(() => prisma.goodsReceiptHeader.findFirstOrThrow({ where: { purchaseOrderId: po, status: 'DRAFT' }, select: { id: true, items: { select: { quantity: true, purchaseRate: true } } } }));
    expect(made.items.map((line) => [Number(line.quantity), Number(line.purchaseRate)])).toEqual([[3, 9]]);

    ok(await authed(app, ctx.token).post(`/api/v1/goods-receipts/${made.id}/post`));
    expect(await stateOf(po)).toBe('FULLY_RECEIVED');
    expect((await detail(po)).receiptProgress.map((row) => row.remainingQty)).toEqual([0, 0]);
  });

  it('puts goods into stock at the same value from the chat and from the website when the prices of the order include GST', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, supplierName, order, receive, stateOf } = await company();
    const chat = await chatOf(ctx);
    const { code } = await asSystem(() => prisma.storageLocation.findUniqueOrThrow({ where: { id: ctx.storageLocationId }, select: { code: true } }));
    // As the order form keeps it: 118 a piece, with 18% GST in it.
    const remarks = encodePoRemarks('', { pricesIncludeTax: true, lineItemTaxes: [{ lineIndex: 0, productId: ctx.productId, taxPercent: 18 }] });
    const po = await order([10], { rate: 118, remarks });
    const stock = async () => {
      const { currentStock, avgCost } = await asSystem(() => prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } }));
      return [Number(currentStock), Number(avgCost)];
    };
    const receiveInChat = async (tool: string, input: Record<string, unknown>) => {
      expect((await chat.ask(tool, { ...input, storage_location: code })).clarify).toBeUndefined();
      expect(await chat.approve()).toMatchObject({ status: 'COMPLETED' });
      const { id } = await asSystem(() => prisma.goodsReceiptHeader.findFirstOrThrow({ where: { purchaseOrderId: po, status: 'DRAFT' }, select: { id: true } }));
      ok(await authed(app, ctx.token).post(`/api/v1/goods-receipts/${id}/post`));
    };

    // The website's form takes the GST off before it sends the price.
    await receive(po, 4, 100);
    expect(await stock()).toEqual([4, 100]);
    await receiveInChat('create_goods_receipt', { supplier_name: supplierName, purchase_order_id: po, items: [{ product_id: ctx.productId, quantity: 2, purchase_rate: 118 }] });
    expect(await stock()).toEqual([6, 100]);
    await receiveInChat('receive_purchase_order', { po_id: po });
    expect(await stock()).toEqual([10, 100]);
    expect(await stateOf(po)).toBe('FULLY_RECEIVED');
    const lines = await asSystem(() => prisma.goodsReceiptItem.findMany({ where: { header: { purchaseOrderId: po } }, orderBy: { createdAt: 'asc' } }));
    expect(lines.map(({ quantity, lineValue }) => [Number(quantity), Number(lineValue)])).toEqual([[4, 400], [2, 200], [4, 400]]);
  });

  it('puts a box into stock at the same value from the chat and from the website, with GST in its price and without', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, supplierName, order } = await company();
    const chat = await chatOf(ctx);
    const { code } = await asSystem(() => prisma.storageLocation.findUniqueOrThrow({ where: { id: ctx.storageLocationId }, select: { code: true } }));
    const { units } = ok<{ units: { id: string; code: string }[] }>(await api.post('/api/v1/uoms/standard'));
    ok(await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: units.find((unit) => unit.code === 'BOX')!.id, factor: 12, isPurchaseDefault: true }] }));
    const withGst = { remarks: encodePoRemarks('', { pricesIncludeTax: true, lineItemTaxes: [{ lineIndex: 0, productId: ctx.productId, taxPercent: 18 }] }) };
    // 600 is 508.47 without GST. A piece of a box at 100 stands on the order at 8.33, and 12 of those are 99.96.
    for (const { rate, cost, more } of [{ rate: 600, cost: 508.47, more: withGst }, { rate: 100, cost: 100, more: {} }]) {
      const po = await order([], { items: [{ productId: ctx.productId, orderQty: 2, rate, uom: 'BOX' }], ...more });
      const fromWebsite = ok<Receipt>(
        await api.post('/api/v1/goods-receipts').send({
          grDate: todayDateString(), shopId: ctx.shopId, purchaseOrderId: po, supplierName,
          items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 1, purchaseRate: cost, uom: 'BOX' })],
        }),
      );
      ok(await api.post(`/api/v1/goods-receipts/${fromWebsite.id}/post`));
      expect((await chat.ask('receive_purchase_order', { po_id: po, storage_location: code })).clarify).toBeUndefined();
      expect(await chat.approve()).toMatchObject({ status: 'COMPLETED' });
      const lines = await asSystem(() => prisma.goodsReceiptItem.findMany({ where: { header: { purchaseOrderId: po } }, select: { quantity: true, lineValue: true } }));
      expect(lines.map(({ quantity, lineValue }) => [Number(quantity), Number(lineValue)])).toEqual([[12, cost], [12, cost]]);
    }
  });

  it('orders what is low from the chat without what is on order already', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, productCode, supplierName, order } = await company();
    const chat = await chatOf(ctx);
    await order([6]);
    const orderLow = () => chat.ask('create_purchase_order', { supplier: supplierName, shop_id: ctx.shopId, from_low_stock: true });

    // Nothing is in stock, and the minimum is 10.
    expect((await orderLow()).summary).toMatch(new RegExp(`On order already, and not ordered again: 6 × [^;]*\\(${productCode}\\)\\.`));
    expect(await chat.approve()).toMatchObject({ status: 'COMPLETED' });
    const orders = ok<{ items: { orderQty: number }[] }[]>(await api.get('/api/v1/purchase-orders').query({ shop_id: ctx.shopId, limit: 100 }));
    expect(orders.flatMap(({ items }) => items.map((line) => line.orderQty)).sort()).toEqual([4, 6]);

    const { clarify, summary } = await orderLow();
    expect([summary, clarify]).toEqual([undefined, expect.stringMatching(/on order already[\s\S]*10 × [\s\S]*4 of it on an order that is not confirmed yet/)]);
  });

  it('orders again what an order of more than 90 days ago never brought, and a forgotten draft, while that order goes on waiting', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, productCode, supplierName, order, stateOf, lowStock, figures, checkStock } = await company();
    const chat = await chatOf(ctx);
    const daysAgo = (days: number) => new Date(Date.parse(`${todayDateString()}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
    const old = await order([20], { poDate: daysAgo(92) });
    await order([30], { poDate: daysAgo(92), confirmed: false });
    expect(figures((await lowStock())[0])).toMatchObject({ onOrder: 0, onDraft: 0 });
    // Its page, the list of orders and the dashboard are about the order.
    expect(await stateOf(old)).toBe('CONFIRMED');

    // 4 of the 10 that are missing come on a younger one: the reports, the chat and the nightly check say the same.
    await order([4], { poDate: daysAgo(88) });
    expect(figures((await lowStock())[0])).toMatchObject({ onOrder: 4, onDraft: 0 });
    const { items } = ok<{ items: Record<string, unknown>[] }>(await api.get('/api/v1/reports/reorder-intelligence').query({ shop_id: ctx.shopId }));
    expect(items[0]).toMatchObject({ productId: ctx.productId, suggestedOrderQty: 10, onOrder: 4, onDraftOrder: 0 });
    const { summary } = await chat.ask('create_purchase_order', { supplier: supplierName, shop_id: ctx.shopId, from_low_stock: true });
    expect(summary).toMatch(new RegExp(`- 6 [^\n]*\\(${productCode}\\)[\\s\\S]*not ordered again: 4 × [^;]*\\(${productCode}\\)\\.`));
    expect(await checkStock()).toMatchObject({ requests: [{ lines: 1 }], checked: 1, skippedOpen: 0 });
  });

  it('takes the replacement of goods that went back to the supplier on the same order, once for each key', async () => {
    if (!E2E_DB_ENABLED) return;
    const { api, productCode, order, askToReceive, receive, detail, stateOf, openValue } = await company();
    const po = await order([10]);
    const receipt = await receive(po, 10);
    expect((await askToReceive(po, 1)).status).toBe(400);

    const ret = ok<{ id: string }>(await api.post('/api/v1/returns/supplier').send({ goodsReceiptId: receipt.id, items: [{ goodsReceiptItemId: receipt.items[0].id, returnQty: 4, reasonCode: 'DAMAGED' }] }));
    ok(await api.post(`/api/v1/returns/supplier/${ret.id}/submit`));
    // Until the supplier accepts it, the goods are in the shop.
    expect([await stateOf(po), await openValue()]).toEqual(['FULLY_RECEIVED', 0]);
    ok(await api.post(`/api/v1/returns/supplier/${ret.id}/acknowledge`));
    // 4 of them at 11 are open again, in the reports too.
    expect([await stateOf(po), await openValue()]).toEqual(['PARTIALLY_RECEIVED', 44]);
    expect((await detail(po)).receiptProgress).toMatchObject([{ orderedQty: 10, receivedQty: 6, remainingQty: 4 }]);

    const tooMany = await askToReceive(po, 5);
    expect(tooMany.status).toBe(400);
    expect(JSON.stringify(tooMany.body)).toContain(`for product ${productCode}. Remaining qty: 4`);
    const key = randomUUID();
    const [first, second] = [ok<Receipt>(await askToReceive(po, 4, key)), ok<Receipt>(await askToReceive(po, 4, key))];
    expect(second.id).toBe(first.id);
    ok(await api.post(`/api/v1/goods-receipts/${first.id}/post`));
    expect(await asSystem(() => prisma.goodsReceiptHeader.count({ where: { purchaseOrderId: po } }))).toBe(2);
    expect([await stateOf(po), await openValue()]).toEqual(['FULLY_RECEIVED', 0]);
  });

  it('says for each low product what is ordered, what is asked for and who sold it last', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, supplierName, order, receive, lowStock, figures } = await company();
    const nothing = { reorder: 24, onOrder: 0, onDraft: 0, requested: 0 };
    const [before] = await lowStock();
    expect([figures(before), before.shop_id, before.last_supplier, before.last_rate]).toEqual([nothing, ctx.shopId, null, null]);

    // A draft counts as ordered, and is no price anybody has paid.
    const po = await order([6], { confirmed: false });
    const [onDraft] = await lowStock();
    expect([figures(onDraft), onDraft.last_supplier]).toEqual([{ ...nothing, onOrder: 6, onDraft: 6 }, null]);

    ok(await api.post(`/api/v1/purchase-orders/${po}/confirm`));
    await receive(po, 2);
    // Neither a cancelled order nor a one-time supplier changes who sold it last, and the cancelled one brings nothing.
    ok(await api.post(`/api/v1/purchase-orders/${await order([50], { rate: 99 })}/cancel`));
    await order([3], { rate: 77, supplierId: undefined, supplier: 'One Time Supplier', oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210' });
    ok(await api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, items: [{ productId: ctx.productId, quantity: 8 }] }));
    const [row] = await lowStock();
    expect(figures(row)).toEqual({ ...nothing, onOrder: 7, requested: 8 });
    expect([row.last_supplier, Number(row.last_rate)]).toEqual([{ id: ctx.supplierId, name: supplierName }, 11]);

    // The reorder report says the same, in numbers.
    const { items } = ok<{ items: Record<string, unknown>[] }>(await api.get('/api/v1/reports/reorder-intelligence').query({ shop_id: ctx.shopId }));
    expect(items[0]).toMatchObject({ productId: ctx.productId, shopId: ctx.shopId, reorderQty: 24, onOrder: 7, onDraftOrder: 0, requested: 8, lastSupplier: { id: ctx.supplierId, name: supplierName }, lastRate: 11 });

    // Without a page the list is the one it always was.
    const plain = ok<Record<string, unknown>[]>(await api.get('/api/v1/reports/low-stock'));
    expect(Object.keys(plain[0]).sort()).toEqual(['category', 'current_stock', 'description', 'min_stock_level', 'product_code', 'product_id']);
  });

  it('keeps these figures to the shop, the company and the people who may see orders', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, order, lowStock, figures } = await company();
    await order([6]);
    const tag = uniqueCode('B').slice(-10);
    const branch = ok<{ id: string }>(
      await api.post('/api/v1/shops').send({ shopNumber: `B-${tag}`, shopName: `Branch ${tag}`, address: 'B Market Street', contactPerson: 'Branch lead', mobile: '+919000000004', email: `branch-${tag.toLowerCase()}@e2e.local` }),
    );
    await asSystem(() => prisma.productPlant.create({ data: { productId: ctx.productId, shopId: branch.id, minStockLevel: 5 } }));

    // The order of one shop is not on the way to the other.
    const byShop = new Map((await lowStock()).map((row) => [row.shop_id, row]));
    expect(figures(byShop.get(ctx.shopId)!).onOrder).toBe(6);
    expect([figures(byShop.get(branch.id)!).onOrder, byShop.get(branch.id)!.last_supplier]).toEqual([0, null]);

    // Sales sees reports and no purchase orders: quantities, without supplier and price.
    const [forSales] = await lowStock({}, await person(RoleName.SALES, ctx.shopId));
    expect([figures(forSales).onOrder, forSales.last_supplier, forSales.last_rate]).toEqual([6, null, null]);
    // Warehouse staff sees the orders of the shop, and no other shop.
    const warehouse = await person(RoleName.WAREHOUSE_STAFF, ctx.shopId);
    expect((await lowStock({}, warehouse)).map((row) => [row.shop_id, Number(row.last_rate)])).toEqual([[ctx.shopId, 11]]);
    await warehouse.get(`/api/v1/reports/low-stock?page=1&shop_id=${branch.id}`).expect(403);

    const other = await company();
    expect((await other.lowStock()).map((row) => [row.shop_id, Number(row.on_order)])).toEqual([[other.ctx.shopId, 0]]);
    await other.api.get(`/api/v1/reports/low-stock?page=1&shop_id=${ctx.shopId}`).expect(403);
    await other.api.get(`/api/v1/purchase-orders?lifecycle=TO_RECEIVE&shop_id=${ctx.shopId}`).expect(403);
    const theirs = await other.api.get('/api/v1/purchase-orders?lifecycle=TO_RECEIVE').expect(200);
    expect((theirs.body as { meta: { total: number } }).meta.total).toBe(0);
    await other.api.post(`/api/v1/material-requests/reorder-check?shop_id=${ctx.shopId}`).expect(403);
  });

  it('asks for nothing that is ordered, tonight or by hand, and once when two people ask at the same time', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, order, receive, checkStock } = await company();
    const requests = () => asSystem(() => prisma.materialRequest.count({ where: { shopId: ctx.shopId } }));

    const po = await order([20]);
    expect(await checkStock()).toEqual({ requests: [], checked: 1, skippedOpen: 1 });
    await app.get(MaterialRequestReorderProcessor).runAll();
    expect(await requests()).toBe(0);
    // Half of it came: 10 in stock is the minimum, and 10 more are to come.
    await receive(po, 10);
    expect(await checkStock()).toEqual({ requests: [], checked: 1, skippedOpen: 1 });
    await receive(po, 10);
    expect(await checkStock()).toEqual({ requests: [], checked: 1, skippedOpen: 0 });

    // The stock goes down, and a draft order stands for it until it is cancelled.
    const { id: issue } = ok<{ id: string }>(
      await api.post('/api/v1/goods-issues').send({ giDate: todayDateString(), shopId: ctx.shopId, issueType: 'Sales Order', issueReason: 'Sales Order', items: [{ productId: ctx.productId, quantity: 15, uom: 'PCS' }] }),
    );
    ok(await api.post(`/api/v1/goods-issues/${issue}/post`));
    const draft = await order([6], { confirmed: false });
    expect(await checkStock()).toEqual({ requests: [], checked: 1, skippedOpen: 1 });
    ok(await api.post(`/api/v1/purchase-orders/${draft}/cancel`));

    const runs = await Promise.all([checkStock(), checkStock()]);
    expect(runs.flatMap((run) => run.requests)).toHaveLength(1);
    expect(runs.map((run) => run.skippedOpen).sort()).toEqual([0, 1]);
    expect(await requests()).toBe(1);
  });

  it('orders what is low once: not again after a lost answer, nor by a second person, while it is on the way and once it has come', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, supplierName, receive, lowStock, figures } = await company();
    const orders = () => asSystem(() => prisma.purchaseOrderHeader.count({ where: { shopId: ctx.shopId, status: { not: 'CANCELLED' } } }));
    const requests = () => asSystem(() => prisma.materialRequest.count({ where: { shopId: ctx.shopId } }));
    /** As the phone sends it. `quantity`: the stock, and what was on the way, when the person looked. */
    const orderLow = (quantity: number, key: string = randomUUID()) =>
      api.post('/api/v1/purchase-orders').set('x-idempotency-key', key).send({
        poDate: todayDateString(), shopId: ctx.shopId, supplier: supplierName, supplierId: ctx.supplierId, items: [{ productId: ctx.productId, orderQty: 24, rate: 11 }], lowStockSeen: [{ productId: ctx.productId, quantity }],
      });
    const askFor = (quantity: number) => api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, items: [{ productId: ctx.productId, quantity: 24 }], lowStockSeen: [{ productId: ctx.productId, quantity }] });
    const refusal = (res: Response) => [res.status, (res.body as { error: { code: string; details: { path: string; message: string }[] } }).error];

    // Two people who both saw nothing on the way, in the same moment.
    const both = await Promise.all([orderLow(0), orderLow(0)]);
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
    const [first] = both.filter(({ status }) => status === 201);
    expect(await orders()).toBe(1);
    expect(refusal(await orderLow(0))).toEqual([409, expect.objectContaining({ code: 'ORDERED_MEANWHILE', details: [{ path: 'items.0.orderQty', message: 'There is more of it by now: 0 in stock, and 24 ordered or asked for' }] })]);
    expect(refusal(await askFor(0))).toEqual([409, expect.objectContaining({ code: 'ORDERED_MEANWHILE', details: [expect.objectContaining({ path: 'items.0.quantity' })] })]);
    expect([await orders(), await requests()]).toEqual([1, 0]);

    // Whoever has seen the 24 may order more, and the answer that got lost is given again, although there is more by now.
    const key = randomUUID();
    const { id } = ok<Order>(await orderLow(24, key));
    expect(ok<Order>(await orderLow(24, key)).id).toBe(id);
    expect(await orders()).toBe(2);

    // Once it has come nothing is on the way any more, and it is there all the same.
    for (const po of [id, ok<Order>(first).id]) {
      ok(await api.post(`/api/v1/purchase-orders/${po}/confirm`));
      await receive(po, 24);
    }
    expect((await orderLow(0)).status).toBe(409);
    // It is not low now, and is still found by itself, in the shop that keeps it.
    expect(await lowStock()).toEqual([]);
    const { rows } = ok<{ rows: (LowRow & { current_stock: string })[] }>(await api.get(`/api/v1/reports/low-stock/${ctx.productId}`));
    expect(rows.map((row) => [row.shop_id, Number(row.current_stock), figures(row)])).toEqual([[ctx.shopId, 48, { reorder: 24, onOrder: 0, onDraft: 0, requested: 0 }]]);
    const other = await company();
    await other.api.get(`/api/v1/reports/low-stock/${ctx.productId}?shop_id=${ctx.shopId}`).expect(403);
    expect(ok<{ rows: unknown[] }>(await other.api.get(`/api/v1/reports/low-stock/${ctx.productId}`)).rows).toEqual([]);
  });

  it('lets only one through when somebody orders what is low while somebody else asks for it', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, supplierName } = await company();
    const lowStockSeen = [{ productId: ctx.productId, quantity: 0 }];
    for (let round = 0; round < 3; round += 1) {
      const ended = await Promise.all([
        api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, items: [{ productId: ctx.productId, quantity: 24 }], lowStockSeen }),
        api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: supplierName, supplierId: ctx.supplierId, items: [{ productId: ctx.productId, orderQty: 24, rate: 11 }], lowStockSeen }),
      ]);
      expect(ended.map(({ status }) => status).sort()).toEqual([201, 409]);
      // Taken back, so that there is nothing on its way in the next round.
      const [asked, ordered] = ended;
      if (asked.status === 201) ok(await api.post(`/api/v1/material-requests/${ok<{ id: string }>(asked).id}/cancel`));
      else ok(await api.post(`/api/v1/purchase-orders/${ok<{ id: string }>(ordered).id}/cancel`));
    }
  });

  it('makes one order of an approved request when two people order it at once', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, supplierName } = await company();
    const { id } = ok<{ id: string }>(await api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, items: [{ productId: ctx.productId, quantity: 8 }] }));
    await asSystem(() => prisma.materialRequest.update({ where: { id }, data: { status: 'APPROVED' } }));
    const orderIt = () => api.post(`/api/v1/material-requests/${id}/purchase-order`).send({ supplier: supplierName });
    expect((await Promise.all([orderIt(), orderIt()])).map(({ status }) => status).sort()).toEqual([201, 400]);
    expect(await asSystem(() => prisma.purchaseOrderHeader.count({ where: { materialRequestId: id } }))).toBe(1);
  });

  it('answers both when one person orders an approved request from a quote while another orders it straight away', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, supplierName } = await company();
    for (let round = 0; round < 4; round += 1) {
      const { id } = ok<{ id: string }>(await api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, items: [{ productId: ctx.productId, quantity: 8 }] }));
      await asSystem(() => prisma.materialRequest.update({ where: { id }, data: { status: 'APPROVED' } }));
      const rfq = ok<{ id: string; items: { id: string }[] }>(
        await api.post('/api/v1/rfqs').send({ shopId: ctx.shopId, rfqDate: todayDateString(), title: 'Prices for rice', materialRequestId: id, suppliers: [ctx.supplierId], items: [{ productId: ctx.productId, quantity: 8, uom: 'PCS' }] }),
      );
      ok(await api.post(`/api/v1/rfqs/${rfq.id}/send`));
      const ended = await Promise.all([
        api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: supplierName, supplierId: ctx.supplierId, rfqId: rfq.id, items: [{ productId: ctx.productId, rfqItemId: rfq.items[0].id, orderQty: 8, rate: 10 }] }),
        api.post(`/api/v1/material-requests/${id}/purchase-order`).send({ supplier: supplierName }),
      ]);
      // The second may be too late, and neither ends because both waited for what the other held.
      const statuses = ended.map(({ status }) => status);
      expect(statuses.filter((status) => status !== 201 && status !== 400)).toEqual([]);
      expect(statuses).toContain(201);
    }
  });

  it('shows the quotes of suppliers to whoever may see the requests for prices, and changes nothing else', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api } = await company();
    const rfq = ok<{ id: string; items: { id: string }[] }>(
      await api.post('/api/v1/rfqs').send({ shopId: ctx.shopId, rfqDate: todayDateString(), title: 'Prices for rice', suppliers: [ctx.supplierId], items: [{ productId: ctx.productId, quantity: 10, uom: 'PCS' }] }),
    );
    ok(await api.post(`/api/v1/rfqs/${rfq.id}/send`));
    const quote = ok<{ id: string }>(
      await api.post('/api/v1/quotations').send({ rfqId: rfq.id, supplierId: ctx.supplierId, items: [{ rfqItemId: rfq.items[0].id, productId: ctx.productId, quantity: 10, uom: 'PCS', unitPrice: 10 }] }),
    );

    // The Purchase manager holds rfq:read and not quote:read.
    const buyer = await person(RoleName.PURCHASE_MANAGER, ctx.shopId);
    expect(ok<{ id: string }[]>(await buyer.get('/api/v1/quotations').query({ rfq_id: rfq.id })).map((row) => row.id)).toEqual([quote.id]);
    expect(ok<{ id: string }>(await buyer.get(`/api/v1/quotations/${quote.id}`)).id).toBe(quote.id);
    await buyer.patch(`/api/v1/quotations/${quote.id}`).send({ notes: 'Changed' }).expect(403);
    await buyer.post(`/api/v1/quotations/${quote.id}/submit`).expect(403);

    const employee = await person(RoleName.EMPLOYEE, ctx.shopId);
    await employee.get('/api/v1/quotations').expect(403);
    await employee.get(`/api/v1/quotations/${quote.id}`).expect(403);

    const other = await company();
    const stranger = await person(RoleName.PURCHASE_MANAGER, other.ctx.shopId);
    expect(ok<unknown[]>(await stranger.get('/api/v1/quotations').query({ rfq_id: rfq.id }))).toEqual([]);
    expect([403, 404]).toContain((await stranger.get(`/api/v1/quotations/${quote.id}`)).status);
  });
});
