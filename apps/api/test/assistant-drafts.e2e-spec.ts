import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AgentTaskService } from '../src/modules/agent-platform/tasks/agent-task.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Card = { id: string; taskNumber: number; summary: string; status: string };

/**
 * AI-1: the assistant panel's drafts. A draft lives in the user's own in-app conversation (an IN_APP channel link,
 * which WhatsApp never reads); only that user, in that company, can see, approve or cancel it; approving runs it
 * once through the ERP service; the card has no WhatsApp "Reply approve" line.
 */
describe('Assistant drafts in the app (e2e)', () => {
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

  /** A supplier draft in this user's in-app conversation, as the create_supplier tool makes it. */
  async function supplierDraft(ctx: WorkflowContext, name: string) {
    const api = authed(app, ctx.token);
    expect(ok<{ draft: Card | null }>(await api.get('/api/v1/assistant/draft')).draft).toBeNull();
    const conversation = await asSystem(() =>
      prisma.conversation.findFirstOrThrow({ where: { companyId: ctx.companyId, userChannelLink: { userId: ctx.user.id, channel: 'IN_APP' } } }),
    );
    return asSystem(() =>
      app.get(AgentTaskService).createDraft({
        companyId: ctx.companyId,
        conversationId: conversation.id,
        requestedById: ctx.user.id,
        type: 'partner.create_supplier',
        payload: { supplierName: name },
        summary: `🏭 *New supplier draft*\nName: ${name}\n\nReply *approve* to create this supplier, *cancel* to discard, or tell me what to change.`,
        steps: ['partner.create_supplier'],
      }),
    );
  }

  it('shows the draft as a card, and approving creates it exactly once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const name = `AI Supplier ${uniqueCode('')}`;
    const task = await supplierDraft(ctx, name);

    const card = ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft')).draft;
    expect(card).toMatchObject({ id: task.id, status: 'WAITING_APPROVAL' });
    expect(card.summary).toContain(name);
    expect(card.summary).not.toMatch(/Reply \*approve\*/);

    const [first, second] = await Promise.all([1, 2].map(() => api.post(`/api/v1/assistant/drafts/${task.id}/approve`)));
    const decisions = [ok<{ status: string; reply: string }>(first), ok<{ status: string; reply: string }>(second)];
    // One tap runs it; the other is told it was already processed (while it runs, or after).
    expect(decisions.filter((d) => d.status === 'COMPLETED' && d.reply.includes('created')).length).toBe(1);
    expect(decisions.filter((d) => /already processed/.test(d.reply)).length).toBe(1);
    expect(await asSystem(() => prisma.supplier.count({ where: { companyId: ctx.companyId, supplierName: name } }))).toBe(1);
    expect(ok<{ draft: Card | null }>(await api.get('/api/v1/assistant/draft')).draft).toBeNull();
    // The in-app link is not a WhatsApp device.
    expect(await asSystem(() => prisma.userChannelLink.count({ where: { userId: ctx.user.id, channel: 'WHATSAPP' } }))).toBe(0);
  });

  it('cancels a draft without creating anything, and keeps it from anyone else', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    const name = `AI Supplier ${uniqueCode('')}`;
    const task = await supplierDraft(ctx, name);

    expect((await authed(app, other.token).post(`/api/v1/assistant/drafts/${task.id}/approve`)).status).toBe(404);
    expect((await authed(app, other.token).post(`/api/v1/assistant/drafts/${task.id}/cancel`)).status).toBe(404);
    expect(ok<{ status: string }>(await authed(app, ctx.token).post(`/api/v1/assistant/drafts/${task.id}/cancel`)).status).toBe('CANCELLED');
    expect(ok<{ status: string; reply: string }>(await authed(app, ctx.token).post(`/api/v1/assistant/drafts/${task.id}/approve`)).reply).toMatch(/already processed/);
    expect(await asSystem(() => prisma.supplier.count({ where: { companyId: ctx.companyId, supplierName: name } }))).toBe(0);
  });
});
