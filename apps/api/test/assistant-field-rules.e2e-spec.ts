import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import type { Response } from 'supertest';
import type { RequestUser } from '../src/common/types/request-user';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ToolRegistry } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { LinkService } from '../src/modules/agent-platform/link/link.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

type Missing = { module: string; key: string; label: string; type: string; records: number; options?: Array<{ value: string; label: string }> };
type Decision = { status: string; reply: string; missingFields?: Missing[] };

/** A company with a field of its own that every supplier needs: a chat draft approved in the phone app asks for it. */
describe('Assistant drafts and required company fields (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  jest.setTimeout(300_000);
  const saved = { mfa: process.env.MFA_REQUIRED_ROLES, admins: process.env.PLATFORM_ADMIN_EMAILS };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} -> ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);

    const admin = authed(app, (await login(app)).accessToken);
    const base = `/api/v1/platform/tenants/${ctx.companyId}`;
    await admin
      .post(`${base}/draft/custom-fields`)
      .send({ moduleKey: 'suppliers', fieldKey: 'zone', label: 'Zone', fieldType: 'select', required: true, options: [{ value: 'north', label: 'North' }, { value: 'south', label: 'South' }] })
      .expect(201);
    await admin
      .post(`${base}/draft/custom-fields`)
      .send({ moduleKey: 'suppliers', fieldKey: 'rating', label: 'Rating', fieldType: 'text', defaultValue: 'new' })
      .expect(201);
    const versions = unwrap<{ version: number }[]>((await admin.get(`${base}/versions`).expect(200)).body);
    await admin.post(`${base}/publish`).send({ expectedBaseVersion: Math.max(0, ...versions.map((v) => v.version)) }).expect(201);
  });

  afterAll(async () => {
    process.env.MFA_REQUIRED_ROLES = saved.mfa;
    process.env.PLATFORM_ADMIN_EMAILS = saved.admins;
    if (app) await app.close();
  });

  /** Drafts a new supplier in the signed-in user's in-app conversation, and gives the card's id. */
  async function draftSupplier(name: string): Promise<string> {
    const api = authed(app, ctx.token);
    expect((await api.get('/api/v1/assistant/draft')).status).toBe(200);
    const link = await asSystem(() => prisma.userChannelLink.findFirstOrThrow({ where: { userId: ctx.user.id, channel: 'IN_APP' } }));
    const conversation = await asSystem(() => prisma.conversation.findFirstOrThrow({ where: { userChannelLinkId: link.id } }));
    const user = (await app.get(LinkService).buildRequestUser(link)) as RequestUser;
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => {
      await app.get(ToolRegistry).get('create_supplier')!.handler({ user, companyId: ctx.companyId, conversationId: conversation.id }, { name });
    });
    return ok<{ draft: { id: string } }>(await api.get('/api/v1/assistant/draft')).draft.id;
  }

  async function phone() {
    const headers = { 'X-Client': 'mobile-app', 'X-Device-Id': `fields-${uniqueCode('D')}`, 'X-Device-Name': 'Pixel' };
    const signedIn = ok<{ accessToken: string }>(
      await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set(headers).send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }),
    );
    return (path: string, body?: Record<string, unknown>) =>
      request(app.getHttpServer()).post(path).set({ ...headers, Authorization: `Bearer ${signedIn.accessToken}` }).send(body);
  }

  const suppliersNamed = (supplierName: string) => asSystem(() => prisma.supplier.findMany({ where: { companyId: ctx.companyId, supplierName }, select: { customFields: true } }));

  it('keeps the draft waiting and names the field, then saves the value and the defaults', async () => {
    if (!E2E_DB_ENABLED) return;
    const name = `Zone Traders ${uniqueCode('Z')}`;
    const id = await draftSupplier(name);
    const post = await phone();
    const approve = `/api/v1/assistant/drafts/${id}/approve`;

    const asked = ok<Decision>(await post(approve));
    expect(asked.status).toBe('WAITING_APPROVAL');
    expect(asked.missingFields).toEqual([
      { module: 'suppliers', record: 'Suppliers', records: 1, key: 'zone', label: 'Zone', type: 'select', options: [{ value: 'north', label: 'North' }, { value: 'south', label: 'South' }] },
    ]);
    const refused = ok<Decision>(await post(approve, { fieldValues: { suppliers: { zone: 'east' } } }));
    expect(refused.status).toBe('WAITING_APPROVAL');
    expect(await suppliersNamed(name)).toHaveLength(0);

    expect(ok<Decision>(await post(approve, { fieldValues: { suppliers: { zone: 'north' } } })).status).toBe('COMPLETED');
    expect(await suppliersNamed(name)).toEqual([{ customFields: { zone: 'north', rating: 'new' } }]);
  });

  it('leaves the website approval as it was', async () => {
    if (!E2E_DB_ENABLED) return;
    const name = `Web Traders ${uniqueCode('W')}`;
    const id = await draftSupplier(name);
    expect(ok<Decision>(await authed(app, ctx.token).post(`/api/v1/assistant/drafts/${id}/approve`)).status).toBe('COMPLETED');
    expect(await suppliersNamed(name)).toHaveLength(1);
  });
});
