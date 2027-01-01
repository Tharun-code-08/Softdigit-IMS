import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const PASSWORD = 'E2eStaff@12345';

type Count = { id: string; status: string; items: { id: string; countedQty: string; expectedQty: string | null }[] };

/** Warehouse staff count the stock of their shop and ask for goods; they approve nothing and change no store. */
describe('Warehouse staff: counting and asking for goods (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  let owner: ReturnType<typeof authed>;
  let staff: ReturnType<typeof authed>;
  let otherShop: string;
  jest.setTimeout(120_000);

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
    owner = authed(app, ctx.token);
    const tag = uniqueCode('WSC');
    otherShop = ok<{ id: string }>(
      await owner.post('/api/v1/shops').send({ shopNumber: tag.slice(0, 20), shopName: `Town ${tag}`, address: 'Town Street', contactPerson: 'Town lead', mobile: '+919000000006', email: `town-${tag.toLowerCase()}@e2e.local` }),
    ).id;
    const email = `counter-${tag.toLowerCase()}@e2e.local`;
    await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } });
      await prisma.user.create({ data: { name: 'Counter', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    staff = authed(app, (await login(app, email, PASSWORD)).accessToken);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('start, count and send a count of their own shop without seeing what the system holds, and do not approve it', async () => {
    if (!E2E_DB_ENABLED) return;
    const approvers = ok<{ id: string }[]>(await staff.get(`/api/v1/stocktakes/approvers?shop_id=${ctx.shopId}`));
    expect(approvers.map((person) => person.id)).toContain(ctx.user.id);

    const body = { shopId: ctx.shopId, approvalAssigneeId: ctx.user.id, productIds: [ctx.productId], countType: 'PRODUCT' };
    const made = ok<Count>(await staff.post('/api/v1/stocktakes').send(body));
    ok(await staff.post(`/api/v1/stocktakes/${made.id}/start`).send({}));
    const line = ok<Count['items'][number]>(await staff.patch(`/api/v1/stocktakes/${made.id}/items/${made.items[0].id}`).send({ countedQty: 3 }));
    expect([Number(line.countedQty), line.expectedQty]).toEqual([3, null]);
    expect(ok<Count>(await staff.get(`/api/v1/stocktakes/${made.id}`)).items[0].expectedQty).toBeNull();
    expect(ok<Count>(await staff.post(`/api/v1/stocktakes/${made.id}/submit`).send({})).status).toBe('PENDING_APPROVAL');

    for (const step of ['approve', 'reject', 'recount', 'take-over', 'post']) {
      expect([step, (await staff.post(`/api/v1/stocktakes/${made.id}/${step}`).send({})).status]).toEqual([step, 403]);
    }
    expect((await staff.post('/api/v1/stocktakes').send({ ...body, shopId: otherShop })).status).toBe(403);
  });

  it('raise and send a request for goods, and change no store', async () => {
    if (!E2E_DB_ENABLED) return;
    const wanted = ok<{ id: string }>(await staff.post('/api/v1/material-requests').send({ shopId: ctx.shopId, purpose: 'PURCHASE', items: [{ productId: ctx.productId, quantity: 2 }] }));
    expect(ok<{ status: string }>(await staff.post(`/api/v1/material-requests/${wanted.id}/submit`).send({ approverId: ctx.user.id })).status).toBe('PENDING_APPROVAL');
    expect((await staff.post('/api/v1/material-requests').send({ shopId: otherShop, purpose: 'PURCHASE', items: [{ productId: ctx.productId, quantity: 2 }] })).status).toBe(403);
    expect((await staff.patch(`/api/v1/shops/${ctx.shopId}`).send({ shopName: 'Mine' })).status).toBe(403);
  });
});
