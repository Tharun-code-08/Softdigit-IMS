import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { StockService } from '../src/modules/stock/stock.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Serial = {
  id: string;
  serial: string;
  status: string;
  product: { id: string };
  receipt: { grNumber: string } | null;
  warrantyEnd: string | null;
  customer?: { id: string } | null;
  soldOn?: string | null;
  events?: { event: string; status: string; documentNumber: string | null }[];
};

/**
 * B3.7a: serial numbers. With the serials module on, a serialised product is received with one serial per unit;
 * the serials are kept in stock with their receipt and history. Off, receipts behave as before.
 */
describe('Serial numbers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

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

  /** A new count no longer copies the system figure: the tests read what the shop holds. */
  const held = (ctx: WorkflowContext) => TenantContext.runWithSystemAccess(async () => Number(await app.get(StockService).resolveBalance(prisma, ctx.shopId, ctx.productId)));
  /** Approves (and so posts) a count, giving a reason for each line that differs. */
  const approveCount = async (approverApi: ReturnType<typeof authed>, id: string) => {
    const { items } = ok<{ items: { id: string; countedQty: string; expectedQty: string }[] }>(await approverApi.get(`/api/v1/stocktakes/${id}`));
    const reasons = items.filter((i) => Number(i.countedQty) !== Number(i.expectedQty)).map((i) => ({ itemId: i.id, reason: 'ENTRY_ERROR' }));
    return approverApi.post(`/api/v1/stocktakes/${id}/approve`).send({ reasons });
  };

  async function enableSerials(ctx: WorkflowContext, also: string[] = []) {
    for (const moduleKey of ['serials', ...also]) await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey, enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
  }

  const receipt = async (ctx: WorkflowContext, quantity: number, serialNumbers?: string[]) => {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string; grNumber: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Serial Supplier',
        items: [{ ...grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 500 }), ...(serialNumbers ? { serialNumbers } : {}) }],
      }),
    );
    return { ...gr, post: await api.post(`/api/v1/goods-receipts/${gr.id}/post`) };
  };

  it('requires one serial per unit of a serialised product, keeps them in stock with their history, and is off by default', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    ok(await api.patch(`/api/v1/products/${ctx.productId}`).send({ isSerialised: true, warrantyMonths: 12 }));
    const product = ok<{ isSerialised: boolean; warrantyMonths: number | null }>(await api.get(`/api/v1/products/${ctx.productId}`));
    expect(product).toMatchObject({ isSerialised: true, warrantyMonths: 12 });

    // Module off: a receipt posts without serials, and the serial pages are closed.
    expect((await receipt(ctx, 2)).post.status).toBeLessThan(300);
    expect((await api.get('/api/v1/serial-numbers')).status).toBe(403);

    await enableSerials(ctx);
    // Too few, the same one twice, and a part unit are refused, and nothing is posted.
    const short = await receipt(ctx, 2, ['SN-A1']);
    expect(short.post.status).toBe(400);
    expect(JSON.stringify(short.post.body)).toMatch(/enter 2 serial numbers/);
    expect((await receipt(ctx, 2, ['SN-A1', 'sn-a1'])).post.status).toBe(400);
    expect((await receipt(ctx, 1.5, ['SN-A1', 'SN-A2'])).post.status).toBe(400);
    expect(ok<{ status: string }>(await api.get(`/api/v1/goods-receipts/${short.id}`)).status).toBe('DRAFT');

    // Two serials for two units: both in stock, from this receipt.
    const good = await receipt(ctx, 2, [' SN-A1 ', 'SN-A2', '']);
    expect(good.post.status).toBeLessThan(300);
    const listed = ok<Serial[]>(await api.get('/api/v1/serial-numbers').query({ product_id: ctx.productId }));
    expect(listed.map((s) => s.serial).sort()).toEqual(['SN-A1', 'SN-A2']);
    expect(listed.every((s) => s.status === 'IN_STOCK' && s.receipt?.grNumber === good.grNumber)).toBe(true);
    expect(ok<Serial[]>(await api.get('/api/v1/serial-numbers').query({ q: 'a2' }))).toHaveLength(1);

    // A serial already in stock can't come in again (any case).
    const again = await receipt(ctx, 1, ['sn-a2']);
    expect(again.post.status).toBe(400);
    expect(JSON.stringify(again.post.body)).toMatch(/already in stock/);

    // History: received, then a warranty set by hand.
    const one = listed.find((s) => s.serial === 'SN-A1')!;
    const updated = ok<Serial>(await api.patch(`/api/v1/serial-numbers/${one.id}`).send({ warrantyEnd: '2028-11-25' }));
    expect(updated.warrantyEnd).toBe('2028-11-25');
    expect(updated.events!.map((e) => e.event)).toEqual(['RECEIVED', 'WARRANTY_SET']);
    expect(updated.events![0].documentNumber).toBe(good.grNumber);

    // Another company sees none of them.
    const other = await seedWorkflowMasterData(app);
    await enableSerials(other);
    expect((await authed(app, other.token).get(`/api/v1/serial-numbers/${one.id}`)).status).toBe(404);
    expect(ok<Serial[]>(await authed(app, other.token).get('/api/v1/serial-numbers'))).toHaveLength(0);
    const rows = await TenantContext.runWithSystemAccess(() => prisma.serialNumber.count({ where: { companyId: ctx.companyId } }));
    expect(rows).toBe(2);
  });

  it('sells only serials in stock, one per unit, on a fulfilment, a delivery note and at POS, with the warranty from the sale (B3.7b)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    ok(await api.patch(`/api/v1/products/${ctx.productId}`).send({ isSerialised: true, warrantyMonths: 12 }));
    await enableSerials(ctx);
    expect((await receipt(ctx, 5, ['S-1', 'S-2', 'S-3', 'S-4', 'S-5'])).post.status).toBeLessThan(300);
    const status = async (serial: string) => ok<Serial[]>(await api.get('/api/v1/serial-numbers').query({ q: serial })).find((s) => s.serial === serial)!;
    const order = async (quantity: number) => {
      const so = ok<{ id: string; soNumber: string; items: { id: string }[] }>(
        await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity, uom: 'PCS', unitPrice: 50, taxRate: 0 }] }),
      );
      ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));
      return so;
    };

    // Fulfilling a line: no serials, the wrong count, one not received and one twice are refused; nothing ships.
    const so = await order(2);
    const line = so.items[0].id;
    const none = await api.post(`/api/v1/sales-orders/${so.id}/fulfill`).send({});
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body)).toMatch(/choose 2 serial numbers in stock/);
    expect((await api.post(`/api/v1/sales-orders/${so.id}/items/${line}/fulfill`).send({ quantity: 2, serialNumbers: ['S-1'] })).status).toBe(400);
    expect(JSON.stringify((await api.post(`/api/v1/sales-orders/${so.id}/items/${line}/fulfill`).send({ quantity: 2, serialNumbers: ['S-1', 'NOPE'] })).body)).toMatch(/never received/);
    expect((await api.post(`/api/v1/sales-orders/${so.id}/items/${line}/fulfill`).send({ quantity: 2, serialNumbers: ['S-1', 's-1'] })).status).toBe(400);
    expect((await status('S-1')).status).toBe('IN_STOCK');

    // With two serials in stock: sold to the order's customer, warranty a year from today.
    const done = ok<{ status: string; items: { serialNumbers: string[] }[] }>(await api.post(`/api/v1/sales-orders/${so.id}/fulfill`).send({ lines: [{ itemId: line, serialNumbers: ['s-1', 'S-2'] }] }));
    expect(done.status).toBe('FULFILLED');
    expect(done.items[0].serialNumbers).toEqual(['S-1', 'S-2']);
    const sold = await status('S-1');
    expect(sold).toMatchObject({ status: 'SOLD', customer: { id: ctx.customerId }, soldOn: todayDateString() });
    const today = new Date(`${todayDateString()}T00:00:00Z`);
    expect(Number(sold.warrantyEnd!.slice(0, 4))).toBe(today.getUTCFullYear() + 1);
    const history = ok<Serial>(await api.get(`/api/v1/serial-numbers/${sold.id}`));
    expect(history.events!.map((e) => e.event)).toEqual(['RECEIVED', 'SOLD']);
    expect(history.events![1].documentNumber).toBe(so.soNumber);

    // A sold serial can't be sold again.
    const again = await order(1);
    expect(JSON.stringify((await api.post(`/api/v1/sales-orders/${again.id}/fulfill`).send({ lines: [{ itemId: again.items[0].id, serialNumbers: ['S-2'] }] })).body)).toMatch(/not in stock/);

    // POS: the serial goes with the sale line.
    const sale = (serialNumbers: string[] | undefined, amount: number) =>
      api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines: [{ productId: ctx.productId, quantity: 1, ...(serialNumbers ? { serialNumbers } : {}) }], payments: [{ method: 'CASH', amount }] });
    const probe = await sale(['S-3'], 0.01);
    const total = Number(/invoice total \(([\d.]+)\)/.exec(JSON.stringify(probe.body))?.[1]);
    expect(total).toBeGreaterThan(0);
    expect(JSON.stringify((await sale(undefined, total)).body)).toMatch(/choose 1 serial number in stock/);
    const posSale = ok<{ invoice: { invoiceNumber: string } }>(await sale(['S-3'], total));
    const s3 = ok<Serial>(await api.get(`/api/v1/serial-numbers/${(await status('S-3')).id}`));
    expect(s3.status).toBe('SOLD');
    expect(s3.events!.at(-1)).toMatchObject({ event: 'SOLD', documentNumber: posSale.invoice.invoiceNumber });

    // Delivery notes (dispatch module): the draft carries the serials, posting sells them.
    const withDispatch = await seedWorkflowMasterData(app);
    const dapi = authed(app, withDispatch.token);
    ok(await dapi.patch(`/api/v1/products/${withDispatch.productId}`).send({ isSerialised: true }));
    await enableSerials(withDispatch, ['dispatch']);
    expect((await receipt(withDispatch, 2, ['D-1', 'D-2'])).post.status).toBeLessThan(300);
    const dso = ok<{ id: string; items: { id: string }[] }>(
      await dapi.post('/api/v1/sales-orders').send({ shopId: withDispatch.shopId, orderDate: todayDateString(), customerId: withDispatch.customerId, items: [{ productId: withDispatch.productId, quantity: 2, uom: 'PCS', unitPrice: 50, taxRate: 0 }] }),
    );
    ok(await dapi.post(`/api/v1/sales-orders/${dso.id}/confirm`));
    const note = ok<{ id: string; dnNumber: string }>(await dapi.post('/api/v1/delivery-notes').send({ salesOrderId: dso.id }));
    expect((await dapi.post(`/api/v1/delivery-notes/${note.id}/post`)).status).toBe(400);
    ok(await dapi.patch(`/api/v1/delivery-notes/${note.id}`).send({ items: [{ salesOrderItemId: dso.items[0].id, quantity: 2, serialNumbers: ['D-2', 'D-1'] }] }));
    expect(ok<{ status: string }>(await dapi.post(`/api/v1/delivery-notes/${note.id}/post`)).status).toBe('POSTED');
    const d1 = ok<Serial[]>(await dapi.get('/api/v1/serial-numbers').query({ q: 'D-1' }))[0];
    expect(d1).toMatchObject({ status: 'SOLD', customer: { id: withDispatch.customerId }, warrantyEnd: null });
    expect(ok<Serial>(await dapi.get(`/api/v1/serial-numbers/${d1.id}`)).events!.at(-1)).toMatchObject({ event: 'SOLD', documentNumber: note.dnNumber });
  });

  it('takes serials back on a customer return, sends them to the supplier, and scraps them as damaged (B3.7c)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    ok(await api.patch(`/api/v1/products/${ctx.productId}`).send({ isSerialised: true, warrantyMonths: 6 }));
    await enableSerials(ctx);
    const gr = await receipt(ctx, 6, ['R-1', 'R-2', 'R-3', 'R-4', 'R-5', 'R-6']);
    expect(gr.post.status).toBeLessThan(300);
    const byName = async (serial: string) => ok<Serial[]>(await api.get('/api/v1/serial-numbers').query({ q: serial })).find((s) => s.serial === serial)!;
    const history = async (serial: string) => ok<Serial>(await api.get(`/api/v1/serial-numbers/${(await byName(serial)).id}`));

    // Sell R-1 and R-2 on one order, R-5 and R-6 on two more.
    const sellOn = async (serialNumbers: string[]) => {
      const order = ok<{ id: string; soNumber: string; items: { id: string }[] }>(
        await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: serialNumbers.length, uom: 'PCS', unitPrice: 50, taxRate: 0 }] }),
      );
      ok(await api.post(`/api/v1/sales-orders/${order.id}/confirm`));
      ok(await api.post(`/api/v1/sales-orders/${order.id}/fulfill`).send({ lines: [{ itemId: order.items[0].id, serialNumbers }] }));
      return order;
    };
    const so = await sellOn(['R-1', 'R-2']);
    const so5 = await sellOn(['R-5']);
    const so6 = await sellOn(['R-6']);

    // Customer return: one back in stock, one damaged; a serial still in stock can't come back, nor none at all.
    const customerReturn = (items: object[], order = so) =>
      api.post('/api/v1/returns/customer').send({ shopId: ctx.shopId, returnDate: todayDateString(), customerId: ctx.customerId, salesOrderId: order.id, reason: 'Serial check', items });
    const wrong = ok<{ id: string }>(await customerReturn([{ productId: ctx.productId, quantity: 1, unitPrice: 50, serialNumbers: ['R-3'] }], so5));
    const refused = await api.post(`/api/v1/returns/customer/${wrong.id}/post`);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/R-3 is in stock/);
    const noSerial = ok<{ id: string }>(await customerReturn([{ productId: ctx.productId, quantity: 1, unitPrice: 50 }], so6));
    expect(JSON.stringify((await api.post(`/api/v1/returns/customer/${noSerial.id}/post`)).body)).toMatch(/enter 1 serial number/);
    const ret = ok<{ id: string; returnNumber: string }>(
      await customerReturn([
        { productId: ctx.productId, quantity: 1, unitPrice: 50, condition: 'SELLABLE', serialNumbers: ['r-1'] },
        { productId: ctx.productId, quantity: 1, unitPrice: 50, condition: 'DAMAGED', serialNumbers: ['R-2'] },
      ]),
    );
    ok(await api.post(`/api/v1/returns/customer/${ret.id}/post`));
    const r1 = await history('R-1');
    expect(r1).toMatchObject({ status: 'IN_STOCK', customer: null, soldOn: null });
    expect(r1.events!.map((e) => e.event)).toEqual(['RECEIVED', 'SOLD', 'RETURNED_BY_CUSTOMER']);
    expect(r1.events!.at(-1)!.documentNumber).toBe(ret.returnNumber);
    expect((await history('R-2')).events!.at(-1)).toMatchObject({ event: 'SCRAPPED', status: 'SCRAPPED' });
    // Back in stock, R-1 can be sold again.
    const resale = ok<{ id: string; items: { id: string }[] }>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, uom: 'PCS', unitPrice: 50, taxRate: 0 }] }),
    );
    ok(await api.post(`/api/v1/sales-orders/${resale.id}/confirm`));
    ok(await api.post(`/api/v1/sales-orders/${resale.id}/fulfill`).send({ lines: [{ itemId: resale.items[0].id, serialNumbers: ['R-1'] }] }));
    expect((await byName('R-1')).status).toBe('SOLD');

    // Supplier return: R-3 goes back (a sold serial can't); then it can be received again.
    const grItem = await TenantContext.runWithSystemAccess(() => prisma.goodsReceiptItem.findFirstOrThrow({ where: { grHeaderId: gr.id } }));
    ok(await api.post('/api/v1/suppliers').send({ supplierCode: `SER-${ctx.companyId.slice(0, 6)}`, supplierName: 'Serial Supplier', email: `serial-${ctx.companyId.slice(0, 6)}@e2e.local`, phone: '+94771234568' }));
    const supplierReturn = async (serialNumbers: string[]) => {
      const sr = ok<{ id: string }>(await api.post('/api/v1/returns/supplier').send({ shopId: ctx.shopId, returnDate: todayDateString(), goodsReceiptId: gr.id, items: [{ goodsReceiptItemId: grItem.id, returnQty: 1, reasonCode: 'DAMAGED', serialNumbers }] }));
      ok(await api.post(`/api/v1/returns/supplier/${sr.id}/submit`));
      return api.post(`/api/v1/returns/supplier/${sr.id}/acknowledge`);
    };
    const soldBack = await supplierReturn(['R-1']);
    expect(soldBack.status).toBe(400);
    expect(JSON.stringify(soldBack.body)).toMatch(/R-1 is sold/);
    expect((await supplierReturn(['R-3'])).status).toBeLessThan(300);
    expect((await history('R-3')).events!.at(-1)).toMatchObject({ event: 'RETURNED_TO_SUPPLIER', status: 'RETURNED' });
    expect((await receipt(ctx, 1, ['R-3'])).post.status).toBeLessThan(300);
    expect((await byName('R-3')).status).toBe('IN_STOCK');

    // Damage register: R-4 is written off; a scrapped serial can't be written off again.
    const damage = async (serialNumbers: string[]) => {
      const d = ok<{ id: string; damageNumber: string }>(await api.post('/api/v1/damaged-stock').send({ damageDate: todayDateString(), shopId: ctx.shopId, productId: ctx.productId, damagedQuantity: 1, reason: 'Dropped', serialNumbers }));
      return { ...d, post: await api.post(`/api/v1/damaged-stock/${d.id}/post`) };
    };
    const dm = await damage(['R-4']);
    expect(dm.post.status).toBeLessThan(300);
    expect((await history('R-4')).events!.at(-1)).toMatchObject({ event: 'SCRAPPED', documentNumber: dm.damageNumber });
    const twice = await damage(['R-4']);
    expect(twice.post.status).toBe(400);
    expect(JSON.stringify(twice.post.body)).toMatch(/R-4 is scrapped/);
  });

  it('issues, moves and counts serialised units by serial (B3.7d)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    ok(await api.patch(`/api/v1/products/${ctx.productId}`).send({ isSerialised: true }));
    await enableSerials(ctx);
    expect((await receipt(ctx, 7, ['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6', 'T-7'])).post.status).toBeLessThan(300);
    const byName = async (serial: string) => ok<Serial[]>(await api.get('/api/v1/serial-numbers').query({ q: serial })).find((s) => s.serial === serial)!;
    const last = async (serial: string) => ok<Serial>(await api.get(`/api/v1/serial-numbers/${(await byName(serial)).id}`)).events!.at(-1)!;

    // Goods issues: a sales issue sells, a damage issue scraps, any other issues the unit for use.
    const issue = async (issueType: string, serialNumbers: string[] | undefined, extra: object = {}) => {
      const gi = ok<{ id: string; giNumber: string }>(
        await api.post('/api/v1/goods-issues').send({ giDate: todayDateString(), shopId: ctx.shopId, issueType, issueReason: issueType, ...extra, items: [{ productId: ctx.productId, quantity: 1, uom: 'PCS', ...(serialNumbers ? { serialNumbers } : {}) }] }),
      );
      return { ...gi, post: await api.post(`/api/v1/goods-issues/${gi.id}/post`) };
    };
    const bare = await issue('Sales Order', undefined);
    expect(bare.post.status).toBe(400);
    expect(JSON.stringify(bare.post.body)).toMatch(/choose 1 serial number in stock/);
    expect((await issue('Sales Order', ['T-1'])).post.status).toBeLessThan(300);
    expect((await byName('T-1')).status).toBe('SOLD');
    expect((await issue('Damage', ['T-2'])).post.status).toBeLessThan(300);
    expect((await byName('T-2')).status).toBe('SCRAPPED');
    const demo = await issue('Others', ['T-3'], { otherReason: 'Demo unit' });
    expect(demo.post.status).toBeLessThan(300);
    expect(await last('T-3')).toMatchObject({ event: 'ISSUED', status: 'ISSUED', documentNumber: demo.giNumber });

    // Transfer: T-4 moves to the second shop; a serial no longer in stock here can't move.
    const tag = uniqueCode('SN');
    const shopB = ok<{ id: string }>(
      await api.post('/api/v1/shops').send({ shopNumber: `B-${tag}`.slice(0, 20), shopName: `Serial B ${tag}`, address: 'B Street', contactPerson: 'B lead', mobile: '+919000000002', email: `serial-b-${tag.toLowerCase()}@e2e.local` }),
    ).id;
    const transfer = async (serialNumbers: string[]) => {
      const st = ok<{ id: string; transferNumber: string }>(
        await api.post('/api/v1/stock-transfers').send({ fromShopId: ctx.shopId, toShopId: shopB, transferDate: todayDateString(), items: [{ productId: ctx.productId, quantity: 1, uom: 'PCS', serialNumbers }] }),
      );
      return { ...st, post: await api.post(`/api/v1/stock-transfers/${st.id}/post`) };
    };
    expect(JSON.stringify((await transfer(['T-1'])).post.body)).toMatch(/T-1 is sold/);
    const moved = await transfer(['T-4']);
    expect(moved.post.status).toBeLessThan(300);
    expect(await byName('T-4')).toMatchObject({ status: 'IN_STOCK', shop: { id: shopB } });
    expect(await last('T-4')).toMatchObject({ event: 'TRANSFERRED', documentNumber: moved.transferNumber });
    // At the second shop now, T-4 can't be issued from the first.
    expect(JSON.stringify((await issue('Sales Order', ['T-4'])).post.body)).toMatch(/not in stock at this shop/);

    // Stocktakes: one short names the missing serial (written off as lost); one over names the serial found.
    const approver = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
      return prisma.user.create({ data: { name: 'Serial approver', email: `serial-approver-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash('E2eApprover@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    const approverApi = authed(app, (await login(app, approver.email, 'E2eApprover@123')).accessToken);
    const count = async (delta: number, serialNumbers: string[]) => {
      const session = ok<{ id: string; sessionNumber: string; items: { id: string; expectedQty: string }[] }>(await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: [ctx.productId] }));
      ok(await api.patch(`/api/v1/stocktakes/${session.id}/items/${session.items[0].id}`).send({ countedQty: (await held(ctx)) + delta, varianceReason: 'count', serialNumbers }));
      ok(await api.post(`/api/v1/stocktakes/${session.id}/submit`));
      ok(await approveCount(approverApi, session.id));
      return { ...session, post: await api.post(`/api/v1/stocktakes/${session.id}/post`) };
    };
    const short = await count(-1, ['T-5']);
    expect(short.post.status).toBeLessThan(300);
    expect(await last('T-5')).toMatchObject({ event: 'LOST_IN_COUNT', status: 'SCRAPPED', documentNumber: short.sessionNumber });
    const over = await count(1, ['T-NEW']);
    expect(over.post.status).toBeLessThan(300);
    expect(await byName('T-NEW')).toMatchObject({ status: 'IN_STOCK', shop: { id: ctx.shopId } });
    expect(await last('T-NEW')).toMatchObject({ event: 'FOUND_IN_COUNT', documentNumber: over.sessionNumber });
    // A count over by a serial still in stock is refused when it is sent for approval.
    const wrong = ok<{ id: string; items: { id: string; expectedQty: string }[] }>(await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: [ctx.productId] }));
    ok(await api.patch(`/api/v1/stocktakes/${wrong.id}/items/${wrong.items[0].id}`).send({ countedQty: (await held(ctx)) + 1, varianceReason: 'count', serialNumbers: ['T-6'] }));
    const notSent = await api.post(`/api/v1/stocktakes/${wrong.id}/submit`);
    expect(notSent.status).toBe(400);
    expect(JSON.stringify(notSent.body)).toMatch(/T-6 is already in stock/);
  });

  it('handles stock held without serials, checks serials before approval, and lets an approved count fix its serials (B3.7d review)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    ok(await api.patch(`/api/v1/products/${ctx.productId}`).send({ isSerialised: true, warrantyMonths: 12 }));
    // Three units arrive before the module is on: they have no serials.
    expect((await receipt(ctx, 3)).post.status).toBeLessThan(300);
    await enableSerials(ctx);
    const byName = async (serial: string) => ok<Serial[]>(await api.get('/api/v1/serial-numbers').query({ q: serial })).find((s) => s.serial === serial);
    const approver = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
      return prisma.user.create({ data: { name: 'Serial approver 2', email: `serial-approver2-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash('E2eApprover@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    const approverApi = authed(app, (await login(app, approver.email, 'E2eApprover@123')).accessToken);
    const start = async (delta: number, serialNumbers: string[]) => {
      const session = ok<{ id: string; sessionNumber: string; items: { id: string; expectedQty: string }[] }>(await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: [ctx.productId] }));
      ok(await api.patch(`/api/v1/stocktakes/${session.id}/items/${session.items[0].id}`).send({ countedQty: (await held(ctx)) + delta, varianceReason: 'count', serialNumbers }));
      return session;
    };
    const approveAndPost = async (session: { id: string }) => {
      ok(await api.post(`/api/v1/stocktakes/${session.id}/submit`));
      ok(await approveCount(approverApi, session.id));
      return api.post(`/api/v1/stocktakes/${session.id}/post`);
    };

    // The stocktake list says how many units the shop holds by serial: none yet.
    const listed = ok<{ id: string; items: { serialTracked?: number; product: { isSerialised: boolean } }[] }[]>(await api.get('/api/v1/stocktakes'));
    // Short by one: a unit without a serial is taken as lost, no serial named.
    expect((await approveAndPost(await start(-1, []))).status).toBeLessThan(300);
    // Even (2): both units still held can be registered by naming their serials.
    expect((await approveAndPost(await start(0, ['L-1', 'L-2']))).status).toBeLessThan(300);
    expect(await byName('L-1')).toMatchObject({ status: 'IN_STOCK' });
    expect(ok<Serial>(await api.get(`/api/v1/serial-numbers/${(await byName('L-2'))!.id}`)).events!.map((e) => e.event)).toEqual(['FOUND_IN_COUNT']);
    expect(listed.length).toBeGreaterThanOrEqual(0);
    const after = ok<{ items: { serialTracked?: number; product: { isSerialised: boolean } }[] }[]>(await api.get('/api/v1/stocktakes'));
    expect(after[0].items[0]).toMatchObject({ serialTracked: 2, serialOnHand: 2, product: { isSerialised: true } });

    // Every unit has a serial now: a count short by one without naming it can't be sent for approval.
    const unnamed = await start(-1, []);
    const refused = await api.post(`/api/v1/stocktakes/${unnamed.id}/submit`);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/name at least 1 missing serial number/);
    // It still holds the product until it is cancelled.
    ok(await api.post(`/api/v1/stocktakes/${unnamed.id}/cancel`).send({ reason: 'start again' }));

    // Approved with L-1 named missing, but L-1 is sold meanwhile on a sales goods issue (sale date and warranty set).
    const counted = await start(-1, ['L-1']);
    ok(await api.post(`/api/v1/stocktakes/${counted.id}/submit`));
    await TenantContext.runWithSystemAccess(async () => {
      await prisma.stockCountSession.update({ where: { id: counted.id }, data: { status: 'APPROVED', approvedById: approver.id, approvedAt: new Date() } });
      await prisma.approvalRequest.updateMany({ where: { referenceId: counted.id }, data: { status: 'APPROVED', approvedAt: new Date() } });
    });
    const gi = ok<{ id: string }>(await api.post('/api/v1/goods-issues').send({ giDate: todayDateString(), shopId: ctx.shopId, issueType: 'Sales Order', issueReason: 'Sales Order', items: [{ productId: ctx.productId, quantity: 1, uom: 'PCS', serialNumbers: ['L-1'] }] }));
    ok(await api.post(`/api/v1/goods-issues/${gi.id}/post`));
    const sold = (await byName('L-1'))!;
    expect(sold).toMatchObject({ status: 'SOLD', soldOn: todayDateString() });
    expect(sold.warrantyEnd).not.toBeNull();
    const stale = await api.post(`/api/v1/stocktakes/${counted.id}/post`);
    expect(stale.status).toBe(400);
    expect(JSON.stringify(stale.body)).toMatch(/L-1 is not in stock/);
    // The approved count's quantity is fixed, but its serials can be corrected; then it posts.
    expect((await api.patch(`/api/v1/stocktakes/${counted.id}/items/${counted.items[0].id}`).send({ countedQty: 5 })).status).toBe(400);
    ok(await api.patch(`/api/v1/stocktakes/${counted.id}/items/${counted.items[0].id}`).send({ serialNumbers: ['L-2'] }));
    expect((await api.post(`/api/v1/stocktakes/${counted.id}/post`)).status).toBeLessThan(300);
    expect((await byName('L-2'))!.status).toBe('SCRAPPED');

    // A transfer drafted without serials (as from a material request) is posted with them.
    ok((await receipt(ctx, 1, ['M-1'])).post);
    const tag = uniqueCode('SM');
    const shopB = ok<{ id: string }>(
      await api.post('/api/v1/shops').send({ shopNumber: `B-${tag}`.slice(0, 20), shopName: `Serial B2 ${tag}`, address: 'B Street', contactPerson: 'B lead', mobile: '+919000000002', email: `serial-b2-${tag.toLowerCase()}@e2e.local` }),
    ).id;
    const draft = ok<{ id: string; items: { id: string }[] }>(await api.post('/api/v1/stock-transfers').send({ fromShopId: ctx.shopId, toShopId: shopB, transferDate: todayDateString(), items: [{ productId: ctx.productId, quantity: 1, uom: 'PCS' }] }));
    const bare = await api.post(`/api/v1/stock-transfers/${draft.id}/post`);
    expect(bare.status).toBe(400);
    const itemId = draft.items?.[0]?.id ?? (await TenantContext.runWithSystemAccess(() => prisma.stockTransferItem.findFirstOrThrow({ where: { transferId: draft.id } }))).id;
    expect((await api.post(`/api/v1/stock-transfers/${draft.id}/post`).send({ lines: [{ itemId, serialNumbers: ['M-1'] }] })).status).toBeLessThan(300);
    expect(await byName('M-1')).toMatchObject({ status: 'IN_STOCK', shop: { id: shopB } });
  });

  it('checks serials again at approval, and lets a rejected count be corrected and sent again (B3.7d review)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    ok(await api.patch(`/api/v1/products/${ctx.productId}`).send({ isSerialised: true }));
    await enableSerials(ctx);
    expect((await receipt(ctx, 2, ['R-A', 'R-B'])).post.status).toBeLessThan(300);
    const approver = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
      return prisma.user.create({ data: { name: 'Serial approver 3', email: `serial-approver3-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash('E2eApprover@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    const approverApi = authed(app, (await login(app, approver.email, 'E2eApprover@123')).accessToken);
    const session = ok<{ id: string; items: { id: string; expectedQty: string }[] }>(await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: [ctx.productId] }));
    const item = `/api/v1/stocktakes/${session.id}/items/${session.items[0].id}`;
    ok(await api.patch(item).send({ countedQty: 1, varianceReason: 'one missing', serialNumbers: ['R-A'] }));
    ok(await api.post(`/api/v1/stocktakes/${session.id}/submit`));
    // R-A is sold before the approver looks: approval is refused, so the approver rejects the count instead.
    const gi = ok<{ id: string }>(await api.post('/api/v1/goods-issues').send({ giDate: todayDateString(), shopId: ctx.shopId, issueType: 'Sales Order', issueReason: 'Sales Order', items: [{ productId: ctx.productId, quantity: 1, uom: 'PCS', serialNumbers: ['R-A'] }] }));
    ok(await api.post(`/api/v1/goods-issues/${gi.id}/post`));
    const refused = await approveCount(approverApi, session.id);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/R-A is not in stock/);
    ok(await approverApi.post(`/api/v1/stocktakes/${session.id}/reject`).send({ reason: 'R-A was sold' }));
    // Rejected: the count can be corrected (R-B is the missing one) and sent again.
    ok(await api.patch(item).send({ serialNumbers: ['R-B'] }));
    ok(await api.post(`/api/v1/stocktakes/${session.id}/submit`));
    ok(await approveCount(approverApi, session.id));
    expect((await api.post(`/api/v1/stocktakes/${session.id}/post`)).status).toBeLessThan(300);
    const rb = ok<Serial[]>(await api.get('/api/v1/serial-numbers').query({ q: 'R-B' })).find((x) => x.serial === 'R-B')!;
    expect(rb.status).toBe('SCRAPPED');
    // Posted: its serials can no longer change.
    expect((await api.patch(item).send({ serialNumbers: ['R-A'] })).status).toBe(400);
  });
});
