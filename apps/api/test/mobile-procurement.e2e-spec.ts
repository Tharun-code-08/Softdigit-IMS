import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Request = { id: string; requestNumber: string; status: string };
type Supplier = { id: string; supplierCode: string; supplierName: string };

/**
 * Mobile 3.3, A17: a person who raises material requests (shop:write, not the people list) can see who may approve
 * them; material requests and suppliers are made once per idempotency key, even when the retry arrives while the
 * first is running.
 */
describe('Phone procurement: approvers and safe retries (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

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

  /** A SALES person of the shop with these permissions added in this company. */
  async function clerk(ctx: WorkflowContext, extra: string[]) {
    const email = `${uniqueCode('mr').toLowerCase()}@e2e.local`;
    const user = await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
      const permissions = [...(Array.isArray(role.permissions) ? (role.permissions as string[]) : []), ...extra];
      await prisma.systemSetting.upsert({ where: { key: rolePermissionsKey(ctx.companyId) }, create: { key: rolePermissionsKey(ctx.companyId), value: { SALES: permissions } }, update: { value: { SALES: permissions } } });
      return prisma.user.create({ data: { name: 'Store clerk', email, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    return { id: user.id, api: authed(app, (await login(app, email, 'E2eUser@123')).accessToken) };
  }

  it('shows a clerk who may approve, and makes one material request per key', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const me = await clerk(ctx, ['shop:write']);

    // The people list is not theirs to read; the approvers are: the owner, never themselves.
    expect((await me.api.get('/api/v1/users')).status).toBe(403);
    const approvers = ok<{ id: string; name: string }[]>(await me.api.get('/api/v1/material-requests/approvers'));
    expect(approvers.map((a) => a.id)).toContain(ctx.user.id);
    expect(approvers.map((a) => a.id)).not.toContain(me.id);
    expect(Object.keys(approvers[0]).sort()).toEqual(['id', 'name']);

    const body = { shopId: ctx.shopId, items: [{ productId: ctx.productId, quantity: 5 }] };
    const key = uniqueCode('mr');
    const twice = await Promise.all([1, 2].map(() => me.api.post('/api/v1/material-requests').set('X-Idempotency-Key', key).send(body)));
    const request = ok<Request>(twice[0]);
    expect(ok<Request>(twice[1]).id).toBe(request.id);
    expect(ok<Request>(await me.api.post('/api/v1/material-requests').send({ ...body, idempotencyKey: key })).id).toBe(request.id);
    expect(await asSystem(() => prisma.materialRequest.count({ where: { shopId: ctx.shopId, requestedById: me.id } }))).toBe(1);
    expect((await me.api.post('/api/v1/material-requests').set('X-Idempotency-Key', key).send({ ...body, notes: 'other' })).status).toBe(409);

    // Sent to an approver from that list.
    expect(ok<Request>(await me.api.post(`/api/v1/material-requests/${request.id}/submit`).send({ approverId: ctx.user.id })).status).toBe('PENDING_APPROVAL');

    // Without shop:write (a plain seller), no approvers list.
    const seller = await clerk(ctx, []);
    expect((await seller.api.get('/api/v1/material-requests/approvers')).status).toBe(403);
  });

  it('makes one supplier per key, where names alone would let a retry make a twin', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const supplierName = `Phone Supplier ${uniqueCode('s')}`;
    const body = { supplierName, phone: '9840012345', taxId: '29ABCDE1234F1Z5' };

    const key = uniqueCode('sup');
    const twice = await Promise.all([1, 2].map(() => api.post('/api/v1/suppliers').set('X-Idempotency-Key', key).send(body)));
    const supplier = ok<Supplier>(twice[0]);
    expect(ok<Supplier>(twice[1]).id).toBe(supplier.id);
    expect(ok<Supplier>(await api.post('/api/v1/suppliers').set('X-Idempotency-Key', key).send(body)).id).toBe(supplier.id);
    expect(await asSystem(() => prisma.supplier.count({ where: { companyId: ctx.companyId, supplierName } }))).toBe(1);
    expect((await api.post('/api/v1/suppliers').set('X-Idempotency-Key', key).send({ ...body, phone: '9000000000' })).status).toBe(409);
  });
});
