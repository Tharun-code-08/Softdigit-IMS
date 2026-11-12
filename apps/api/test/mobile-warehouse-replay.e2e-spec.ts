import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

describe('mobile warehouse concurrent replay (database integration)', () => {
  let app: INestApplication;
  jest.setTimeout(120000);
  beforeAll(async () => {
    if (!E2E_DB_ENABLED) throw new Error('Explicit disposable DATABASE_URL required; this suite must not silently pass without a database');
    app = await createE2eApp();
  });
  afterAll(async () => { await app?.close(); });
  it('creates one receipt for concurrent duplicates, then posts one ledger movement', async () => {
    const tenant = await seedWorkflowMasterData(app);
    const api = authed(app, tenant.token);
    const key = randomUUID();
    const payload = { shopId: tenant.shopId, grDate: todayDateString(), supplierName: 'Audit supplier', items: [grLineItem({ productId: tenant.productId, storageLocationId: tenant.storageLocationId, quantity: 5, purchaseRate: 2 })] };
    const replies = await Promise.all(Array.from({ length: 4 }, () => api.post('/api/v1/goods-receipts').set('x-idempotency-key', key).send(payload)));
    expect(replies.map((response) => response.status)).toEqual([201, 201, 201, 201]);
    const ids = replies.map((response) => unwrap<{ id: string }>(response.body).id);
    expect(new Set(ids).size).toBe(1);
    const db = app.get(PrismaService);
    expect(await db.stockLedger.count({ where: { shopId: tenant.shopId, productId: tenant.productId } })).toBe(0);
    await api.post(`/api/v1/goods-receipts/${ids[0]}/post`).expect(201);
    await api.post(`/api/v1/goods-receipts/${ids[0]}/post`).expect(409);
    const ledger = await db.stockLedger.findMany({ where: { shopId: tenant.shopId, productId: tenant.productId } });
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].inQty)).toBe(5);
    expect(Number(ledger[0].balanceQty)).toBe(5);
    await api.post('/api/v1/goods-receipts').set('x-idempotency-key', key).send({ ...payload, remarks: 'changed intent' }).expect(409);
    const other = await seedWorkflowMasterData(app);
    await authed(app, other.token).post('/api/v1/goods-receipts').send(payload).expect(403);
  });
});
