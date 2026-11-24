import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Po = { id: string; supplier: string; supplierId: string | null };
type Supplier = { id: string; supplierCode: string; supplierName: string };

/** B3.4b: purchase orders link to their supplier record; the supplier text stays for unmatched orders. */
describe('Purchase order supplier link (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(180_000);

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
  const order = (ctx: WorkflowContext, body: { supplier: string; supplierId?: string }) =>
    authed(app, ctx.token).post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, ...body, items: [{ productId: ctx.productId, orderQty: 1, rate: 10 }] });

  it('links by the supplier given, or by a name or code that matches exactly one supplier', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const supplier = ok<Supplier>(await api.get(`/api/v1/suppliers/${ctx.supplierId}`));

    // By name, ignoring case and spaces; by code.
    const byName = ok<Po>(await order(ctx, { supplier: `  ${supplier.supplierName.toUpperCase()} ` }));
    expect(byName.supplierId).toBe(supplier.id);
    expect(ok<Po>(await order(ctx, { supplier: supplier.supplierCode.toLowerCase() })).supplierId).toBe(supplier.id);
    // Given: the text takes the record's name.
    const given = ok<Po>(await order(ctx, { supplier: 'whatever was typed', supplierId: supplier.id }));
    expect(given).toMatchObject({ supplierId: supplier.id, supplier: supplier.supplierName });
    // No match: unlinked, the text kept.
    const loose = ok<Po>(await order(ctx, { supplier: 'Roadside Vendor' }));
    expect(loose).toMatchObject({ supplierId: null, supplier: 'Roadside Vendor' });
    expect(ok<Po>(await api.get(`/api/v1/purchase-orders/${loose.id}`)).supplierId).toBeNull();

    // Editing: new text relinks (or unlinks); a given supplier links.
    expect(ok<Po>(await api.patch(`/api/v1/purchase-orders/${byName.id}`).send({ supplier: 'Roadside Vendor' })).supplierId).toBeNull();
    expect(ok<Po>(await api.patch(`/api/v1/purchase-orders/${loose.id}`).send({ supplierId: supplier.id }))).toMatchObject({ supplierId: supplier.id, supplier: supplier.supplierName });
    // Editing something else leaves the link alone.
    expect(ok<Po>(await api.patch(`/api/v1/purchase-orders/${loose.id}`).send({ remarks: 'Rush' })).supplierId).toBe(supplier.id);

    // Two suppliers answering to the same text: left unlinked rather than guessed.
    const twinRes = await api.post('/api/v1/suppliers').send({ supplierCode: supplier.supplierName.slice(0, 30), supplierName: `Twin ${Date.now()}`, email: `twin-${Date.now()}@e2e.local`, phone: '+94771234569' });
    if (twinRes.status === 201) expect(ok<Po>(await order(ctx, { supplier: supplier.supplierName })).supplierId).toBeNull();
  });

  it("refuses another company's supplier", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    expect((await order(b, { supplier: 'X', supplierId: a.supplierId })).status).toBe(400);
    // Another company's supplier name doesn't link either.
    const supplierA = ok<Supplier>(await authed(app, a.token).get(`/api/v1/suppliers/${a.supplierId}`));
    expect(ok<Po>(await order(b, { supplier: supplierA.supplierName })).supplierId).toBeNull();
  });
});
