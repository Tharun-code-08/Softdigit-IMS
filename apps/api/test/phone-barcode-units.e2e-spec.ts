import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Row = { id: string; barcode: string; productId: string; uomId: string | null; unit: { code: string; factor: number } | null };
type List = { items: Row[]; total: number };

/** A phone keeps all barcodes of the company for when there is no signal, and has to know how many pieces a box holds. */
describe('Phone: the barcodes of a company with their units (e2e)', () => {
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

  it('lists a piece and a box as a scan reads them, in pages without a gap, and nothing of another company', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { units } = ok<{ units: { id: string; code: string }[] }>(await api.post('/api/v1/uoms/standard'));
    const box = units.find((u) => u.code === 'BOX')!;
    ok(await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: box.id, factor: 12 }] }));
    const code = uniqueCode('PBU');
    const add = async (barcodeValue: string, more: object = {}) => ok<Row>(await api.post(`/api/v1/barcodes/products/${ctx.productId}`).send({ barcodeValue, ...more }));
    await add(`${code}-PIECE`);
    await add(`${code}-BOX`, { uomId: box.id });
    for (const n of [1, 2, 3]) await add(`${code}-${n}`);

    const all = ok<List>(await api.get('/api/v1/barcodes').query({ limit: 500 }));
    const unitOf = (barcode: string) => all.items.find((row) => row.barcode === barcode)!.unit;
    expect(unitOf(`${code}-PIECE`)).toBeNull();
    expect(unitOf(`${code}-BOX`)).toEqual({ code: 'BOX', factor: 12 });
    expect(unitOf(`${code}-BOX`)).toEqual(ok<{ unit: unknown }>(await api.get('/api/v1/barcodes/lookup').query({ code: `${code}-BOX` })).unit);

    const paged: string[] = [];
    for (let page = 1; paged.length < all.total; page += 1) {
      const { items } = ok<List>(await api.get('/api/v1/barcodes').query({ limit: 2, page }));
      if (!items.length) break;
      paged.push(...items.map((row) => row.id));
    }
    expect(paged).toEqual(all.items.map((row) => row.id));
    expect(new Set(paged).size).toBe(all.total);

    const other = await seedWorkflowMasterData(app);
    const theirs = ok<List>(await authed(app, other.token).get('/api/v1/barcodes').query({ limit: 500 })).items;
    expect(theirs.filter((row) => row.productId === ctx.productId || row.barcode.startsWith(code))).toEqual([]);
  });
});
