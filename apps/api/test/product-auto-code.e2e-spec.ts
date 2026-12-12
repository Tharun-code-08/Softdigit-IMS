import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/** Products added without a code, one request after another, each get the next number of their category. */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());

describeDb('Automatic product codes (e2e)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createE2eApp();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('numbers a second product after the first', async () => {
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const shop = await asSystem(() => app.get(PrismaService).shop.findUniqueOrThrow({ where: { id: ctx.shopId }, select: { shopNumber: true } }));
    const add = async (description: string) => {
      const res = await api.post('/api/v1/products/bulk-upsert').send({ rows: [{ description, uom: 'pcs', category: 'General', purchasePrice: 10, sellingPrice: 12, openingStock: 0, minStockLevel: 0, shopNumber: shop.shopNumber }] });
      if (res.status >= 300) throw new Error(JSON.stringify(res.body));
      const [row] = unwrap<{ results: Array<{ productCode: string; status: string; message?: string }> }>(res.body).results;
      if (row?.status !== 'created') throw new Error(row?.message ?? 'not created');
      return row.productCode;
    };

    expect([await add('Auto code one'), await add('Auto code two'), await add('Auto code three')]).toEqual(['GEN001', 'GEN002', 'GEN003']);
  });
});
