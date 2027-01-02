import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Row = { id: string; status: string };
type Request = Row & { approvalId: string | null; items: { orderedQuantity: string }[]; transfers: { id: string }[] };

const PASSWORD = 'E2eUser@123';

/** A wrong damage report or transfer can be put right while it is a draft: nothing has left the stock yet. */
describe('Changing and deleting drafts of damage reports and transfers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  let owner: Api;
  let productId: string;
  let otherProduct: string;
  let secondShop: string;
  jest.setTimeout(180_000);

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  async function person(role: RoleName, shopId: string): Promise<{ id: string; api: Api }> {
    const email = `dsd-${role.toLowerCase()}-${randomUUID().slice(0, 8)}@e2e.local`;
    const { id } = await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({ data: { name: role, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId, isActive: true } });
    });
    return { id, api: authed(app, (await login(app, email, PASSWORD)).accessToken) };
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
    owner = authed(app, ctx.token);
    const code = uniqueCode('DSD');
    const product = async (productCode: string) =>
      ok<Row>(
        await owner.post('/api/v1/products').send({ productCode, description: productCode, uom: 'PCS', category: 'e2e', purchasePrice: 10, sellingPrice: 15, gstRate: 0, plants: [{ shopId: ctx.shopId, openingStock: 30 }] }),
      ).id;
    productId = await product(code);
    otherProduct = await product(uniqueCode('DSD'));
    secondShop = ok<Row>(
      await owner.post('/api/v1/shops').send({ shopNumber: code.slice(0, 20), shopName: `Second ${code}`, address: 'B Street', contactPerson: 'Lead', mobile: '+919000000004', email: `${code.toLowerCase()}@e2e.local` }),
    ).id;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const report = async (key: string = randomUUID()) =>
    ok<Row>(await owner.post('/api/v1/damaged-stock').set('x-idempotency-key', key).send({ damageDate: todayDateString(), shopId: ctx.shopId, productId, damagedQuantity: 2, reason: 'broken' }));
  const transfer = async (more: object = {}) =>
    ok<Row>(await owner.post('/api/v1/stock-transfers').send({ transferDate: todayDateString(), fromShopId: ctx.shopId, toShopId: secondShop, items: [{ productId, quantity: 2, uom: 'PCS' }], ...more }));
  const onHand = () =>
    asSystem(async () => Number((await prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shopId, productId } } })).currentStock));

  it('takes a draft away for good, and leaves a posted one', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [path, make] of [['damaged-stock', () => report()], ['stock-transfers', () => transfer()]] as const) {
      const draft = await make();
      const before = await onHand();
      expect(ok(await owner.delete(`/api/v1/${path}/${draft.id}`))).toEqual({ ok: true });
      expect(await onHand()).toBe(before);
      // Gone: a second delete, after a lost answer, hears so.
      expect((await owner.get(`/api/v1/${path}/${draft.id}`)).status).toBe(404);
      expect((await owner.delete(`/api/v1/${path}/${draft.id}`)).status).toBe(404);

      const posted = await make();
      ok(await owner.post(`/api/v1/${path}/${posted.id}/post`).send({}));
      expect((await owner.delete(`/api/v1/${path}/${posted.id}`)).status).toBe(400);
      expect(ok<Row>(await owner.get(`/api/v1/${path}/${posted.id}`)).status).toBe('POSTED');
    }
    const told = await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, action: 'DELETE', entityType: { in: ['DAMAGED_STOCK', 'STOCK_TRANSFER'] } } }));
    expect(told.map((row) => row.entityType).sort()).toEqual(['DAMAGED_STOCK', 'STOCK_TRANSFER']);
  });

  it('changes a draft as the phone does, with only what is another, and leaves a posted one', async () => {
    if (!E2E_DB_ENABLED) return;
    type Report = Row & { damageDate: string; productId: string; damagedQuantity: string; reason: string; remarks: string | null; serialNumbers: string[] };
    const draft = await report();
    const change = (id: string, body: object) => owner.patch(`/api/v1/damaged-stock/${id}`).send(body);
    expect(ok<Report>(await change(draft.id, { damagedQuantity: 3, serialNumbers: ['S1', 'S2', 'S3'], remarks: 'Back room' }))).toMatchObject({ damagedQuantity: '3', reason: 'broken', remarks: 'Back room', serialNumbers: ['S1', 'S2', 'S3'] });
    // The serial numbers go with the product that they were of.
    expect(ok<Report>(await change(draft.id, { productId: otherProduct, damagedQuantity: 1, serialNumbers: [] }))).toMatchObject({ productId: otherProduct, serialNumbers: [], remarks: 'Back room' });
    expect((await change(draft.id, { damagedQuantity: 100_000 })).status).toBeGreaterThanOrEqual(400);

    const posted = await report();
    ok(await owner.post(`/api/v1/damaged-stock/${posted.id}/post`).send({}));
    expect((await change(posted.id, { damagedQuantity: 1 })).status).toBe(400);
    // At the same moment: whoever comes second finds it posted, or the change is posted with it.
    const both = await report();
    const before = await onHand();
    const [changed, out] = await Promise.all([change(both.id, { damagedQuantity: 1 }), owner.post(`/api/v1/damaged-stock/${both.id}/post`).send({})]);
    expect(out.status).toBeLessThan(300);
    expect(changed.status < 300 || changed.status === 400).toBe(true);
    const now = ok<Report>(await owner.get(`/api/v1/damaged-stock/${both.id}`));
    expect([now.status, before - (await onHand())]).toEqual(['POSTED', Number(now.damagedQuantity)]);
    // Two changes at the same moment: neither writes back what the other has changed.
    const shared = await report();
    const dayBefore = new Date(Date.parse(todayDateString()) - 86_400_000).toISOString().slice(0, 10);
    for (const res of await Promise.all([change(shared.id, { damageDate: dayBefore }), change(shared.id, { remarks: 'Wet' })])) ok(res);
    const after = ok<Report>(await owner.get(`/api/v1/damaged-stock/${shared.id}`));
    expect([after.damageDate.slice(0, 10), after.remarks]).toEqual([dayBefore, 'Wet']);
  });

  it('makes a damage report once for a key, and anew when its draft was deleted since', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = randomUUID();
    const first = await report(key);
    expect((await report(key)).id).toBe(first.id);
    ok(await owner.delete(`/api/v1/damaged-stock/${first.id}`));
    const again = await report(key);
    expect(again.id).not.toBe(first.id);
    expect((await report(key)).id).toBe(again.id);
  });

  it('opens the request again that a transfer was made from', async () => {
    if (!E2E_DB_ENABLED) return;
    const manager = await person(RoleName.INVENTORY_MANAGER, ctx.shopId);
    const asked = ok<Request>(await owner.post('/api/v1/material-requests').send({ shopId: secondShop, purpose: 'TRANSFER', items: [{ productId, quantity: 4 }] }));
    const sent = ok<Request>(await owner.post(`/api/v1/material-requests/${asked.id}/submit`).send({ approverId: manager.id }));
    ok(await manager.api.post(`/api/v1/approvals/${sent.approvalId}/approve`).send({}));
    const request = async () => ok<Request>(await owner.get(`/api/v1/material-requests/${asked.id}`));

    const draft = ok<Row>(await owner.post(`/api/v1/material-requests/${asked.id}/transfer`).send({ fromShopId: ctx.shopId }));
    expect(await request()).toMatchObject({ status: 'ORDERED', items: [{ orderedQuantity: '4' }] });
    ok(await owner.delete(`/api/v1/stock-transfers/${draft.id}`));
    expect(await request()).toMatchObject({ status: 'APPROVED', items: [{ orderedQuantity: '0' }], transfers: [] });
    // So the goods can be sent from it once more.
    ok(await owner.post(`/api/v1/material-requests/${asked.id}/transfer`).send({ fromShopId: ctx.shopId }));
    expect((await request()).status).toBe('ORDERED');
  });

  it('is not for another company, another shop or a role that makes none', async () => {
    if (!E2E_DB_ENABLED) return;
    const [damage, move] = [await report(), await transfer()];
    const paths = [`/api/v1/damaged-stock/${damage.id}`, `/api/v1/stock-transfers/${move.id}`];

    const stranger = authed(app, (await seedWorkflowMasterData(app)).token);
    for (const path of paths) expect([403, 404]).toContain((await stranger.delete(path)).status);

    const viewer = (await person(RoleName.VIEWER, ctx.shopId)).api;
    for (const path of paths) expect((await viewer.delete(path)).status).toBe(403);

    // Staff of the second shop see the transfer that comes to them, and may not take it away.
    const keeper = (await person(RoleName.WAREHOUSE_STAFF, secondShop)).api;
    expect((await keeper.get(paths[1])).status).toBe(200);
    for (const path of paths) expect((await keeper.delete(path)).status).toBe(403);

    for (const path of paths) expect(ok<Row>(await owner.get(path)).status).toBe('DRAFT');
  });
});
