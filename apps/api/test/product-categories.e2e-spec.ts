import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Category = { id: string; name: string; code: string; skuPrefix: string; defaultHsnCode?: string };

/**
 * Product categories live with the company (they used to live in each browser): one list for
 * every admin and device, the starter list the first time, other companies never see it, and a
 * browser's own list is brought over once without duplicates.
 */
describe('Product categories (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const PASSWORD = 'E2eUser@123';
  async function viewer(ctx: WorkflowContext) {
    const user = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } });
      return prisma.user.create({
        data: { name: 'Viewer', email: `pc-viewer-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return authed(app, (await login(app, user.email, PASSWORD)).accessToken);
  }

  it('keeps one list per company, shared, isolated and imported once', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);

    // First read: the starter list.
    const starter = unwrap<Category[]>((await apiA.get('/api/v1/product-categories').expect(200)).body);
    expect(starter.map((c) => c.name)).toEqual(['Grocery', 'Household', 'Beverages', 'Electronics', 'Others']);

    const bakery = unwrap<Category>((await apiA.post('/api/v1/product-categories').send({ name: 'Bakery', defaultHsnCode: '1905' }).expect(201)).body);
    expect(bakery).toMatchObject({ code: 'BAKE', skuPrefix: 'BAK', defaultHsnCode: '1905' });
    expect((await apiA.post('/api/v1/product-categories').send({ name: 'BAKERY' })).status).toBe(409);
    expect((await apiA.post('/api/v1/product-categories').send({ name: 'X', defaultHsnCode: '12' })).status).toBe(400);

    // Another company never sees it, and cannot change or delete it.
    const listB = unwrap<Category[]>((await apiB.get('/api/v1/product-categories').expect(200)).body);
    expect(listB.map((c) => c.name)).not.toContain('Bakery');
    expect((await apiB.patch(`/api/v1/product-categories/${bakery.id}`).send({ name: 'Mine' })).status).toBe(404);
    expect((await apiB.delete(`/api/v1/product-categories/${bakery.id}`)).status).toBe(404);

    // A browser's own list comes over without duplicates; repeating it adds nothing.
    const browserList = [{ name: 'grocery', code: 'GROC', skuPrefix: 'GRC' }, { name: 'Stationery', code: 'STAT', skuPrefix: 'STA' }];
    const first = unwrap<{ added: number; categories: Category[] }>((await apiA.post('/api/v1/product-categories/import').send({ categories: browserList }).expect(201)).body);
    expect(first.added).toBe(1);
    expect(first.categories.map((c) => c.name)).toEqual(expect.arrayContaining(['Grocery', 'Stationery', 'Bakery']));
    expect(unwrap<{ added: number }>((await apiA.post('/api/v1/product-categories/import').send({ categories: browserList }).expect(201)).body).added).toBe(0);

    // Viewers read but do not change.
    const view = await viewer(a);
    expect(unwrap<Category[]>((await view.get('/api/v1/product-categories').expect(200)).body).length).toBeGreaterThan(0);
    expect((await view.post('/api/v1/product-categories').send({ name: 'Nope' })).status).toBe(403);

    // Deleting every category leaves the list empty: the starter list does not come back.
    for (const c of unwrap<Category[]>((await apiA.get('/api/v1/product-categories').expect(200)).body)) {
      await apiA.delete(`/api/v1/product-categories/${c.id}`).expect(200);
    }
    expect(unwrap<Category[]>((await apiA.get('/api/v1/product-categories').expect(200)).body)).toEqual([]);
    // A deleted name can be added again.
    await apiA.post('/api/v1/product-categories').send({ name: 'Bakery' }).expect(201);
  });
});
