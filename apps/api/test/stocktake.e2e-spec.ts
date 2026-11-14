import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/** Creating a stocktake: the approver must be another active user of the same company (#280). */
describe('Stocktake create (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(60_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const APPROVER_PASSWORD = 'E2eApprover@123';
  const addUser = (shopId: string, tag: string) =>
    TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
      return prisma.user.create({
        data: {
          name: `Approver ${tag}`,
          email: `approver-${tag}-${Date.now()}@e2e.local`,
          passwordHash: await bcrypt.hash(APPROVER_PASSWORD, 4),
          roleId: role.id,
          shopId,
          isActive: true,
        },
      });
    });

  it('creates a stocktake with an approver from the same company, and refuses one from another', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const approver = await addUser(a.shopId, 'a');
    const outsider = await addUser(b.shopId, 'b');
    const api = authed(app, a.token);

    const created = await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: [a.productId] });
    // The error body in the failure message says why, if this is not a 201.
    expect(created.status === 201 ? 201 : JSON.stringify(created.body)).toBe(201);
    const session = unwrap<{ id: string; items: unknown[] }>(created.body);
    expect(session.items).toHaveLength(1);

    await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: outsider.id, productIds: [a.productId] }).expect(400);
    await api.post('/api/v1/stocktakes').send({ approvalAssigneeId: a.user.id, productIds: [a.productId] }).expect(400);
  });

  it('counts, submits, is approved by the approver, and posts the variance to stock', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const approver = await addUser(a.shopId, 'flow');
    const counter = authed(app, a.token);
    const approverApi = authed(app, (await login(app, approver.email, APPROVER_PASSWORD)).accessToken);

    const session = unwrap<{ id: string; items: { id: string; expectedQty: string }[] }>(
      (await counter.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: [a.productId] }).expect(201)).body,
    );
    expect(unwrap<{ id: string }[]>((await counter.get('/api/v1/stocktakes').expect(200)).body).map((s) => s.id)).toContain(session.id);

    const [item] = session.items;
    const counted = Number(item.expectedQty) + 3;
    await counter.patch(`/api/v1/stocktakes/${session.id}/items/${item.id}`).send({ countedQty: counted, varianceReason: 'found extra' }).expect(200);
    await counter.post(`/api/v1/stocktakes/${session.id}/submit`).expect(201);

    // The counter can't approve their own count; the assigned approver can.
    await counter.post(`/api/v1/stocktakes/${session.id}/approve`).expect(400);
    await approverApi.post(`/api/v1/stocktakes/${session.id}/approve`).expect(201);

    const posted = unwrap<{ status: string }>((await counter.post(`/api/v1/stocktakes/${session.id}/post`).expect(201)).body);
    expect(posted.status).toBe('POSTED');
    const adjustment = await TenantContext.runWithSystemAccess(() =>
      prisma.stockLedger.findFirst({ where: { shopId: a.shopId, productId: a.productId, transactionType: 'ADJUSTMENT' }, orderBy: { createdAt: 'desc' } }),
    );
    expect(Number(adjustment?.inQty)).toBe(3);
  });
  it('decided from the approvals inbox, concurrent approvals decide it once and move the stocktake once', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const approver = await addUser(a.shopId, 'inbox');
    const counter = authed(app, a.token);
    const approverApi = authed(app, (await login(app, approver.email, APPROVER_PASSWORD)).accessToken);

    const session = unwrap<{ id: string; items: { id: string; expectedQty: string }[] }>(
      (await counter.post('/api/v1/stocktakes').send({ approvalAssigneeId: approver.id, productIds: [a.productId] }).expect(201)).body,
    );
    const [item] = session.items;
    await counter.patch(`/api/v1/stocktakes/${session.id}/items/${item.id}`).send({ countedQty: Number(item.expectedQty) + 1, varianceReason: 'found one' }).expect(200);
    const submitted = unwrap<{ approvalId: string }>((await counter.post(`/api/v1/stocktakes/${session.id}/submit`).expect(201)).body);

    // Five approvals of the same request at once, through the generic inbox route.
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => approverApi.post(`/api/v1/approvals/${submitted.approvalId}/approve`).send({})),
    );
    // The usage guard can refuse a burst with 503 "request was not executed"
    // (it never reaches the approval); those are not decisions, so leave them out.
    const executed = results.filter(
      (r) => !(r.status === 503 && JSON.stringify(r.body).includes('request was not executed')),
    );
    const statuses = executed.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    // The losers get a conflict (or the pre-check's "already APPROVED"), never a second decision.
    expect(statuses.every((s) => [200, 400, 409].includes(s))).toBe(true);

    const [request, stocktake] = await TenantContext.runWithSystemAccess(() =>
      Promise.all([
        prisma.approvalRequest.findUniqueOrThrow({ where: { id: submitted.approvalId } }),
        prisma.stockCountSession.findUniqueOrThrow({ where: { id: session.id } }),
      ]),
    );
    expect(request.status).toBe('APPROVED');
    expect(stocktake.status).toBe('APPROVED');
    expect(stocktake.approvedById).toBe(approver.id);
  });
});
