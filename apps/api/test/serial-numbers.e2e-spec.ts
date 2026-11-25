import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Serial = {
  id: string;
  serial: string;
  status: string;
  product: { id: string };
  receipt: { grNumber: string } | null;
  warrantyEnd: string | null;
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

  async function enableSerials(ctx: WorkflowContext) {
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'serials', enabled: true, actorId: ctx.user.id });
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
});
