import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InvoiceStatus } from '@prisma/client';
import request = require('supertest');
import type { Response } from 'supertest';
import { signStepUpPass } from '../src/common/auth/step-up';
import type { RequestUser } from '../src/common/types/request-user';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ToolRegistry, type AgentToolContext } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { LinkService } from '../src/modules/agent-platform/link/link.service';
import { TaskFlowService } from '../src/modules/agent-platform/tasks/task-flow.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { setModule } from './helpers/module-config';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

type Card = { id: string; taskNumber: number; type: string; summary: string; status: string; stepUp: boolean };
type Drafted = { task_number?: number; summary?: string; clarify?: string };

/**
 * AI-4: drafts that move money (customer receipts) and change partner details. Approving a payment from a
 * phone-app session needs a step-up pass, as POST /payments does; the website is not asked; a WhatsApp "approve"
 * never runs it. Each draft records the money once. Asking a customer to pay sends one email, as it was shown, and only
 * after the approval.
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
    const run = (tool: string, input: Record<string, unknown>, said?: AgentToolContext['said']) =>
      asTenant(ctx.companyId, async () => (await app.get(ToolRegistry).get(tool)!.handler({ user, companyId: ctx.companyId, conversationId: conversation.id, said }, input)) as Drafted);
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

  it('asks a customer to pay by one email, after the approval, as it was shown', async () => {
    if (!E2E_DB_ENABLED) return;
    // Mail is only captured: nothing below may reach a real provider.
    expect(process.env.MAIL_TRANSPORT).toBe('json');
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await setModule(app, ctx, 'accounting', true);
    const today = todayDateString();
    const own = 'accounts@customer.test';
    const customer = await asSystem(() => prisma.customer.update({ where: { id: ctx.customerId }, data: { email: own } }));
    const invoice = ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 1000, invoiceDate: today, dueDate: today }));
    const { link, run } = await toolContext(ctx);
    const mails = () => asSystem(() => prisma.documentEmailOutbox.findMany({ where: { companyId: ctx.companyId, entityType: 'payment-request' } }));
    const waiting = async () => ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft')).draft;
    const approve = async (id: string) => ok<{ status: string; reply: string; record?: unknown }>(await api.post(`/api/v1/assistant/drafts/${id}/approve`));
    const ask = (input: Record<string, unknown> = {}, said?: AgentToolContext['said']) => run('ask_for_payment', { invoice_number: invoice.invoiceNumber, ...input }, said);

    // Drafting sends nothing. Part of it is paid before the approval: then the email shown would be wrong, and none goes.
    const first = await ask();
    for (const words of [customer.customerName, 'Still owed: ₹1,000', `Goes to: ${own}`, 'No payment request was sent']) expect(first.summary).toContain(words);
    const stale = await waiting();
    expect(stale).toMatchObject({ type: 'collections.payment_request', stepUp: false });
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 400, method: 'Cash' }));
    const refused = await approve(stale.id);
    expect(refused.status).toBe('FAILED');
    expect(refused.reply).toContain('Nothing was sent');
    expect(await mails()).toEqual([]);

    // Tapped twice at once, and once more when the answer was lost: one email, for what is open now.
    expect((await ask()).summary).toContain('Still owed: ₹600');
    const { id } = await waiting();
    const answers = await Promise.all([approve(id), approve(id)]);
    expect(answers.filter(({ status, reply }) => status === 'COMPLETED' && reply.includes('on its way')).length).toBe(1);
    expect((await approve(id)).record).toEqual({ kind: 'invoice', id: invoice.id, number: invoice.invoiceNumber, nextStep: null });
    expect(await mails()).toEqual([expect.objectContaining({ entityId: invoice.id, recipient: own, status: 'SENT' })]);
    const requests = await asSystem(() => prisma.paymentRequest.findMany({ where: { invoiceId: invoice.id } }));
    expect(requests.map(({ amount, recipient }) => [Number(amount), recipient])).toEqual([[600, own]]);

    // Asked again: it says when they were asked. The customer wants no more mail before it is approved, by a text as on WhatsApp.
    expect((await ask()).summary).toContain('Asked last on');
    const again = await waiting();
    const stop = await asSystem(() => prisma.customerContactChannel.create({ data: { companyId: ctx.companyId, customerId: ctx.customerId, channel: 'EMAIL', address: own, consentState: 'OPTED_OUT' } }));
    const task = await asSystem(() => prisma.agentTask.findUniqueOrThrow({ where: { id: again.id }, include: { steps: true } }));
    expect(await asTenant(ctx.companyId, () => app.get(TaskFlowService).handleDecision(link, task, 'approve'))).toContain('asked not to get emails');
    expect((await ask()).clarify).toContain('asked not to get emails');
    expect((await api.post('/api/v1/accounting/payment-requests').send({ invoiceId: invoice.id })).status).toBe(400);
    expect(await mails()).toHaveLength(1);
    await asSystem(() => prisma.customerContactChannel.delete({ where: { id: stop.id } }));

    // A colleague asks from the page between the draft and its approval: the customer gets one email and not two.
    await ask();
    const twice = await waiting();
    ok(await api.post('/api/v1/accounting/payment-requests').send({ invoiceId: invoice.id }));
    expect(await approve(twice.id)).toMatchObject({ status: 'FAILED', reply: expect.stringContaining('was asked to pay') });
    expect(await mails()).toHaveLength(2);

    // Another address only when the person wrote it themselves.
    const other = 'boss@customer.test';
    expect((await ask({ recipient: other }, { person: ['remind them'], assistant: [other] })).clarify).toContain(`did not write ${other}`);
    expect((await ask({ recipient: other }, { person: [`send it to ${other}`], assistant: [] })).summary).toContain(`Goes to: ${other}`);
    expect((await approve((await waiting()).id)).status).toBe('COMPLETED');
    expect((await mails()).map(({ recipient }) => recipient).sort()).toEqual([own, own, other].sort());
  });

  it('puts a photographed slip on the right bill, and stops the same slip a second time', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { accounts } = await activateBooks(app, ctx);
    const today = todayDateString();
    const bill = async (totalValue: number) => ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue, invoiceDate: today, dueDate: today }));
    const [other, meant] = [await bill(1000), await bill(700)];
    const { customerName } = await asSystem(() => prisma.customer.findUniqueOrThrow({ where: { id: ctx.customerId } }));
    const { run } = await toolContext(ctx);
    const approve = async () => {
      const { draft } = ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft'));
      return ok<{ status: string; reply: string }>(await api.post(`/api/v1/assistant/drafts/${draft.id}/approve`));
    };

    const slip = { customer: customerName, amount: 700, method: 'upi', reference: '4312 5678 9012', paid_on: today };
    expect((await run('record_customer_payment', { ...slip, amount: 300 })).clarify).toContain(meant.invoiceNumber);
    expect((await run('record_customer_payment', slip)).summary).toContain(`Invoice: ${meant.invoiceNumber}`);
    expect(await asSystem(() => prisma.paymentReceipt.count({ where: { shopId: ctx.shopId } }))).toBe(0);
    expect((await approve()).status).toBe('COMPLETED');
    const [receipt] = await asSystem(() => prisma.paymentReceipt.findMany({ where: { shopId: ctx.shopId } }));
    expect([receipt!.invoiceId, Number(receipt!.amount), receipt!.receiptDate.toISOString().slice(0, 10)]).toEqual([meant.id, 700, today]);

    // Paid in another way between the draft and its approval: the answer is plain that nothing was recorded.
    await run('record_customer_payment', { customer: customerName, amount: 1000 });
    ok(await api.post('/api/v1/payments').send({ invoiceId: other.id, amount: 300, method: 'Cash' }));
    const late = await approve();
    expect(late.status).toBe('FAILED');
    expect(late.reply).toMatch(/exceeds open balance[\s\S]*Nothing was created/);

    // The other bill is still open, and the same slip is not put on it.
    const again = { ...slip, reference: 'UTR 431256789012' };
    for (const input of [again, { ...again, is_another: true }]) expect((await run('record_customer_payment', input)).clarify).toContain(receipt!.receiptNumber);
    const said = { person: ['yes, he paid twice'], assistant: [`${receipt!.receiptNumber} has that reference. Is this another payment?`] };
    const second = await run('record_customer_payment', { ...again, is_another: true }, said);
    expect(second.summary).toContain(`Invoice: ${other.invoiceNumber}`);
    expect(second.summary).toContain('has the same reference');
    expect((await approve()).status).toBe('COMPLETED');

    // Money that went out, found by the supplier and the amount.
    const supplierBill = ok<{ id: string; billNumber: string }>(
      await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('SLIP'), items: [{ description: 'Packing boxes', accountId: accounts.office_rent, quantity: 1, unitCost: 500, gstRate: 0 }] }),
    );
    const { supplierName } = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const cheque = { supplier: supplierName, amount: 500, method: 'cheque', reference: '000123' };
    expect((await run('record_supplier_payment', cheque)).summary).toContain(`Bill: ${supplierBill.billNumber}`);
    expect((await approve()).status).toBe('COMPLETED');
    expect((await run('record_supplier_payment', cheque)).clarify).toContain('already recorded');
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
