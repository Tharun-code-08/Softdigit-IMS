import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Request = {
  id: string;
  requestNumber: string;
  status: string;
  purpose: string;
  approvalId: string | null;
  rejectionReason: string | null;
  decidedById: string | null;
  items: { productId: string; quantity: string; product: { productCode: string } }[];
};

/** B3.3a: material requests, drafted by a shop and approved through the approvals inbox by someone else. */
describe('Material requests (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(180_000);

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
  const PASSWORD = 'E2eUser@123';
  async function addUser(ctx: WorkflowContext, role: RoleName, tag: string) {
    const user = await TenantContext.runWithSystemAccess(async () => {
      const row = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({
        data: { name: `${role} ${tag}`, email: `mr-${tag}-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: row.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return { user, api: authed(app, (await login(app, user.email, PASSWORD)).accessToken) };
  }

  it('drafts, edits, sends for approval, and moves with the decision in the approvals inbox', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const manager = await addUser(ctx, RoleName.SHOP_MANAGER, 'manager');

    const draft = ok<Request>(await api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, requiredBy: '2027-02-01', items: [{ productId: ctx.productId, quantity: 12 }] }));
    expect(draft).toMatchObject({ status: 'DRAFT', purpose: 'PURCHASE', items: [{ productId: ctx.productId, quantity: '12' }] });
    expect(draft.requestNumber).toMatch(/MR/);
    // A product twice, none of the company's, or no lines are refused.
    expect((await api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, items: [{ productId: ctx.productId, quantity: 1 }, { productId: ctx.productId, quantity: 2 }] })).status).toBe(400);
    expect((await api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, items: [{ productId: '00000000-0000-4000-8000-000000000000', quantity: 1 }] })).status).toBe(400);
    expect((await api.post('/api/v1/material-requests').send({ shopId: ctx.shopId, items: [] })).status).toBe(400);

    const edited = ok<Request>(await api.put(`/api/v1/material-requests/${draft.id}`).send({ purpose: 'TRANSFER', items: [{ productId: ctx.productId, quantity: 20, notes: 'For the weekend' }] }));
    expect(edited).toMatchObject({ purpose: 'TRANSFER', items: [{ quantity: '20' }] });

    // The requester can't approve their own request.
    expect((await api.post(`/api/v1/material-requests/${draft.id}/submit`).send({ approverId: ctx.user.id })).status).toBe(400);
    const pending = ok<Request>(await api.post(`/api/v1/material-requests/${draft.id}/submit`).send({ approverId: manager.user.id }));
    expect(pending.status).toBe('PENDING_APPROVAL');
    // Waiting on the approver: no edits, no cancelling.
    expect((await api.put(`/api/v1/material-requests/${draft.id}`).send({ items: [{ productId: ctx.productId, quantity: 1 }] })).status).toBe(400);
    expect((await api.post(`/api/v1/material-requests/${draft.id}/cancel`)).status).toBe(400);

    // Rejected in the inbox: back to the requester with the reason, who changes it and sends it again.
    ok(await manager.api.post(`/api/v1/approvals/${pending.approvalId}/reject`).send({ rejectionReason: 'Too many' }));
    const rejected = ok<Request>(await api.get(`/api/v1/material-requests/${draft.id}`));
    expect(rejected).toMatchObject({ status: 'REJECTED', rejectionReason: 'Too many', decidedById: manager.user.id });
    ok(await api.put(`/api/v1/material-requests/${draft.id}`).send({ purpose: 'TRANSFER', items: [{ productId: ctx.productId, quantity: 10 }] }));
    const again = ok<Request>(await api.post(`/api/v1/material-requests/${draft.id}/submit`).send({ approverId: manager.user.id }));
    expect(again.approvalId).not.toBe(pending.approvalId);

    // Approved in the inbox.
    ok(await manager.api.post(`/api/v1/approvals/${again.approvalId}/approve`).send({}));
    const approved = ok<Request>(await api.get(`/api/v1/material-requests/${draft.id}`));
    expect(approved).toMatchObject({ status: 'APPROVED', rejectionReason: null, decidedById: manager.user.id });
    expect(ok<Request[]>(await api.get(`/api/v1/material-requests?status=APPROVED&shop_id=${ctx.shopId}`)).map((r) => r.id)).toEqual([draft.id]);

    // An approved request can still be withdrawn before it's ordered.
    expect(ok<Request>(await api.post(`/api/v1/material-requests/${draft.id}/cancel`)).status).toBe('CANCELLED');
    // The inbox won't take a material request made by hand (it's asked for by submitting one).
    expect((await api.post('/api/v1/approvals').send({ approvalType: 'MATERIAL_REQUEST', assignedTo: manager.user.id, referenceId: draft.id })).status).toBe(400);
  });

  it("keeps each company's requests to itself, with forced row-level security", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    const request = ok<Request>(await apiA.post('/api/v1/material-requests').send({ shopId: a.shopId, items: [{ productId: a.productId, quantity: 1 }] }));
    expect((await apiB.get(`/api/v1/material-requests/${request.id}`)).status).toBe(404);
    expect(ok<Request[]>(await apiB.get('/api/v1/material-requests'))).toEqual([]);
    // B can't ask for A's product, or for A's shop.
    expect((await apiB.post('/api/v1/material-requests').send({ shopId: b.shopId, items: [{ productId: a.productId, quantity: 1 }] })).status).toBe(400);
    expect([403, 404]).toContain((await apiB.post('/api/v1/material-requests').send({ shopId: a.shopId, items: [{ productId: b.productId, quantity: 1 }] })).status);
    const rows = await prisma.$queryRaw<{ relname: string; protected: boolean }[]>`SELECT relname, (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname IN ('material_requests', 'material_request_items') ORDER BY relname`;
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.protected)).toBe(true);
  });
});
