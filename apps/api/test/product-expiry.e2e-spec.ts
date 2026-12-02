import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * Opening stock's batch and expiry follow the product's expiry tracking: optional for most goods (the default),
 * required when the product's expiry dates are MANDATORY.
 */
describe('Product expiry tracking and opening stock (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  it('takes opening stock without batch or expiry unless the product’s expiry dates are required', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const product = (code: string, extra: Record<string, unknown> = {}, plant: Record<string, unknown> = {}) => ({
      productCode: code,
      description: `Item ${code}`,
      uom: 'pcs',
      category: 'Stationery',
      purchasePrice: 10,
      sellingPrice: 15,
      ...extra,
      plants: [{ shopId: ctx.shopId, openingStock: 25, minStockLevel: 0, ...plant }],
    });

    const pen = ok<{ id: string; expiryTracking: string; plants: { batchNumber: string | null; expiryDate: string | null }[] }>(
      await api.post('/api/v1/products').send(product(uniqueCode('PEN'))),
    );
    expect(pen.expiryTracking).toBe('OPTIONAL');
    expect(pen.plants[0]).toMatchObject({ batchNumber: null, expiryDate: null });

    const refused = await api.post('/api/v1/products').send(product(uniqueCode('MED'), { expiryTracking: 'MANDATORY' }));
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('give the batch number and expiry date');

    const medicine = ok<{ expiryTracking: string; plants: { batchNumber: string; expiryDate: string }[] }>(
      await api.post('/api/v1/products').send(product(uniqueCode('MED'), { expiryTracking: 'MANDATORY' }, { batchNumber: 'B-12', expiryDate: '2028-06-30' })),
    );
    expect(medicine).toMatchObject({ expiryTracking: 'MANDATORY', plants: [{ batchNumber: 'B-12', expiryDate: '2028-06-30' }] });

    // The setting can be changed later.
    expect(ok<{ expiryTracking: string }>(await api.patch(`/api/v1/products/${pen.id}`).send({ expiryTracking: 'NONE' })).expiryTracking).toBe('NONE');
    expect((await api.post('/api/v1/products').send(product(uniqueCode('BAD'), { expiryTracking: 'SOMETIMES' }))).status).toBe(400);
  });
});
