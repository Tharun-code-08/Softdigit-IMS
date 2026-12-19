import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Feed = { data: { id: string; assignedTo: string; documentNumber: string }[]; total: number };

/** The approvals inbox: whose requests are listed, search over every page, and giving a request to someone else. */
describe('Approvals inbox (e2e)', () => {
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

  const PASSWORD = 'E2eApprover@123';

  async function world() {
    const a = await seedWorkflowMasterData(app);
    const add = (tag: string, roleName: RoleName = RoleName.ADMIN) =>
      TenantContext.runWithSystemAccess(async () => {
        const role = await prisma.role.findFirstOrThrow({ where: { name: roleName } });
        return prisma.user.create({ data: { name: `Person ${tag}`, email: `${uniqueCode(tag).toLowerCase()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: a.shopId, isActive: true } });
      });
    const first = await add('first');
    const second = await add('second');
    const viewer = await add('viewer', RoleName.VIEWER);
    const as = async (email: string) => authed(app, (await login(app, email, PASSWORD)).accessToken);
    const owner = authed(app, a.token);
    const session = unwrap<{ id: string; items: { id: string }[] }>((await owner.post('/api/v1/stocktakes').send({ approvalAssigneeId: first.id, productIds: [a.productId] }).expect(201)).body);
    await owner.patch(`/api/v1/stocktakes/${session.id}/items/${session.items[0]!.id}`).send({ countedQty: 0 }).expect(200);
    const sent = unwrap<{ approvalId: string; sessionNumber: string }>((await owner.post(`/api/v1/stocktakes/${session.id}/submit`).send({}).expect(201)).body);
    return { a, owner, first, second, viewer, firstApi: await as(first.email), secondApi: await as(second.email), session, sent };
  }

  const feed = async (api: ReturnType<typeof authed>, query: Record<string, string>) => unwrap<Feed>((await api.get('/api/v1/approvals').query(query).expect(200)).body);
  const waiting = async (api: ReturnType<typeof authed>) => unwrap<{ count: number }>((await api.get('/api/v1/approvals/count/pending').expect(200)).body).count;

  it('lists what waits on me, what I sent, and everything, and searches all of them', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    expect((await feed(w.owner, {})).total).toBe(0);
    expect((await feed(w.owner, { box: 'sent' })).total).toBe(1);
    expect((await feed(w.owner, { box: 'all' })).total).toBe(1);
    expect((await feed(w.firstApi, {})).total).toBe(1);
    expect((await feed(w.secondApi, {})).total).toBe(0);
    expect((await feed(w.owner, { box: 'all', search: w.sent.sessionNumber.toLowerCase() })).total).toBe(1);
    expect((await feed(w.owner, { box: 'all', search: 'nothing-like-this' })).total).toBe(0);
    // The number on the button is what waits on the person, not the company's total.
    expect(await waiting(w.owner)).toBe(0);
    expect(await waiting(w.firstApi)).toBe(1);
  });

  it('refuses an unknown sort field and an empty rejection reason', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    await w.firstApi.get('/api/v1/approvals').query({ sortBy: 'password' }).expect(400);
    await w.firstApi.post(`/api/v1/approvals/${w.sent.approvalId}/reject`).send({ rejectionReason: '   ' }).expect(400);
  });

  it('gives a stock count to another approver, who can then approve it from the count', async () => {
    if (!E2E_DB_ENABLED) return;
    const w = await world();
    const path = `/api/v1/approvals/${w.sent.approvalId}`;
    const choices = unwrap<{ id: string }[]>((await w.firstApi.get(`${path}/assignees`).expect(200)).body).map((p) => p.id);
    expect(choices).toContain(w.second.id);
    expect(choices).not.toContain(w.viewer.id);
    expect(choices).not.toContain(w.a.user.id);
    await w.secondApi.get(`${path}/assignees`).expect(200);
    await w.firstApi.post(`${path}/reassign`).send({ assignedTo: w.viewer.id }).expect(400);
    await w.firstApi.post(`${path}/reassign`).send({ assignedTo: w.second.id, reason: 'on leave' }).expect(200);
    expect((await feed(w.secondApi, {})).total).toBe(1);
    expect((await feed(w.firstApi, {})).total).toBe(0);
    const reasons = w.session.items.map((i) => ({ itemId: i.id, reason: 'ENTRY_ERROR' }));
    await w.firstApi.post(`/api/v1/stocktakes/${w.session.id}/approve`).send({ reasons }).expect(400);
    await w.secondApi.post(`/api/v1/stocktakes/${w.session.id}/approve`).send({ reasons }).expect(201);
  });
});
