import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InvoiceStatus } from '@prisma/client';
import request = require('supertest');
import type { Response } from 'supertest';
import { signStepUpPass } from '../src/common/auth/step-up';
import type { RequestUser } from '../src/common/types/request-user';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ToolRegistry } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { LinkService } from '../src/modules/agent-platform/link/link.service';
import { TaskFlowService } from '../src/modules/agent-platform/tasks/task-flow.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

type Card = { id: string; taskNumber: number; type: string; summary: string; status: string; stepUp: boolean };
type Drafted = { task_number?: number; summary?: string; clarify?: string };

/**
 * AI-4: drafts that move money (customer receipts) and change partner details. Approving a payment from a
 * phone-app session needs a step-up pass, as POST /payments does; the website is not asked; a WhatsApp "approve"
 * never runs it. Each draft records the money once.
 */
describe('Assistant actions: payments and partner changes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const saved = process.env.MFA_REQUIRED_ROLES;
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const asTenant = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  /** The signed-in user as the assistant's tools see them, and their in-app conversation. */
  async function toolContext(ctx: WorkflowContext) {
    expect((await authed(app, ctx.token).get('/api/v1/assistant/draft')).status).toBe(200);
    const link = await asSystem(() => prisma.userChannelLink.findFirstOrThrow({ where: { userId: ctx.user.id, channel: 'IN_APP' } }));
    const conversation = await asSystem(() => prisma.conversation.findFirstOrThrow({ where: { userChannelLinkId: link.id } }));
    const user = (await app.get(LinkService).buildRequestUser(link)) as RequestUser;
    const run = (tool: string, input: Record<string, unknown>) =>
      asTenant(ctx.companyId, async () => (await app.get(ToolRegistry).get(tool)!.handler({ user, companyId: ctx.companyId, conversationId: conversation.id }, input)) as Drafted);
    return { link, run };
  }

  async function phoneSession(ctx: WorkflowContext) {
    const deviceId = `ai4-${uniqueCode('D')}`;
    const headers = { 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel' };
    const signedIn = ok<{ accessToken: string; user: { id: string } }>(
      await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set(headers).send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }),
    );
    const post = (path: string, extra: Record<string, string> = {}) =>
      request(app.getHttpServer()).post(path).set({ ...headers, Authorization: `Bearer ${signedIn.accessToken}`, ...extra });
    const pass = () => signStepUpPass(app.get(ConfigService), signedIn.user.id, deviceId).token;
    return { post, pass };
  }

  it('drafts a customer receipt, records it once from the website, and needs a step-up pass from the phone', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = new Date().toISOString().slice(0, 10);
    const invoice = ok<{ id: string; invoiceNumber: string; status: InvoiceStatus }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 1000, invoiceDate: today, dueDate: today }),
    );
    const { link, run } = await toolContext(ctx);

    expect((await run('record_customer_payment', { invoice_number: invoice.invoiceNumber, amount: 5000 })).clarify).toMatch(/Only ₹1,000 is still owed/);
    expect((await run('record_customer_payment', { invoice_number: 'NO-SUCH-1' })).clarify).toMatch(/No invoice numbered/);

    const first = await run('record_customer_payment', { invoice_number: invoice.invoiceNumber.toLowerCase(), amount: 400, method: 'gpay', reference: 'UTR123' });
    expect(first.summary).toContain('Amount received: ₹400');
    expect(first.summary).toContain('Still owed after this: ₹600');
    expect(first.summary).toContain('Method: UPI');
    const card = ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft')).draft;
    expect(card).toMatchObject({ type: 'payments.record_customer_payment', stepUp: true, status: 'WAITING_APPROVAL' });

    // WhatsApp cannot confirm it's you: a text "approve" leaves the draft alone.
    const task = await asSystem(() => prisma.agentTask.findUniqueOrThrow({ where: { id: card.id }, include: { steps: true } }));
    expect(await app.get(TaskFlowService).handleDecision(link, task, 'approve')).toMatch(/only be approved in the SoftdigitIMS app/);

    // The website: approved without a pass (as POST /payments), recorded once.
    const [a, b] = await Promise.all([1, 2].map(() => api.post(`/api/v1/assistant/drafts/${card.id}/approve`)));
    const replies = [ok<{ status: string; reply: string }>(a), ok<{ status: string; reply: string }>(b)];
    expect(replies.filter((r) => r.status === 'COMPLETED' && r.reply.includes('Payment of ₹400 recorded')).length).toBe(1);
    expect(await asSystem(() => prisma.paymentReceipt.count({ where: { invoiceId: invoice.id } }))).toBe(1);

    // The phone: the rest of the invoice, refused without a pass (the draft stays), then approved with one.
    await run('record_customer_payment', { invoice_number: invoice.invoiceNumber });
    const rest = ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft')).draft;
    expect(rest.summary).toContain('Amount received: ₹600');
    const phone = await phoneSession(ctx);
    const refused = await phone.post(`/api/v1/assistant/drafts/${rest.id}/approve`);
    expect(refused.status).toBe(403);
    expect(refused.body?.error?.code ?? refused.body?.code).toBe('STEP_UP_REQUIRED');
    expect(ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft')).draft.id).toBe(rest.id);
    expect(ok<{ status: string }>(await phone.post(`/api/v1/assistant/drafts/${rest.id}/approve`, { 'X-Step-Up': phone.pass() })).status).toBe('COMPLETED');

    const after = await asSystem(() => prisma.invoiceHeader.findUniqueOrThrow({ where: { id: invoice.id } }));
    expect(after.status).toBe(InvoiceStatus.PAID);
    expect(Number(after.paidValue)).toBe(1000);
    expect((await run('record_customer_payment', { invoice_number: invoice.invoiceNumber })).clarify).toMatch(/already fully paid/);
  });

  it('drafts a change to a supplier and saves only what changed', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const supplier = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const { run } = await toolContext(ctx);

    expect((await run('update_supplier', { supplier: supplier.supplierName, phone: supplier.phone ?? '' })).clarify).toBeDefined();
    const drafted = await run('update_supplier', { supplier: supplier.supplierCode, phone: '9840011111', city: 'Chennai' });
    expect(drafted.summary).toContain('Phone: ');
    expect(drafted.summary).toContain('9840011111');
    expect(drafted.summary).toContain('City: ');

    const card = ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft')).draft;
    expect(card.stepUp).toBe(false);
    expect(ok<{ status: string; reply: string }>(await api.post(`/api/v1/assistant/drafts/${card.id}/approve`))).toMatchObject({ status: 'COMPLETED' });
    const after = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    expect(after).toMatchObject({ phone: '9840011111', city: 'Chennai', supplierName: supplier.supplierName, email: supplier.email });
  });
});
