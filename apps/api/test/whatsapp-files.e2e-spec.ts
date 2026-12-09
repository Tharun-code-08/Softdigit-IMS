import type { INestApplication } from '@nestjs/common';
import { ImportStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { WhatsAppAdapter } from '../src/modules/agent-platform/channels/whatsapp/whatsapp.adapter';
import { ConversationService } from '../src/modules/agent-platform/conversation/conversation.service';
import { TaskFlowService } from '../src/modules/agent-platform/tasks/task-flow.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { uniqueCode } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * AI-5: a spreadsheet sent on WhatsApp goes through Data import (the BullMQ worker validates it) and becomes a draft
 * in that WhatsApp conversation; tapping Approve there imports it once. Meta's media download is stubbed; the rest
 * is the real service, worker and database.
 */
describe('Files sent on WhatsApp (e2e)', () => {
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
    jest.restoreAllMocks();
  });

  async function until<T>(read: () => Promise<T | null | undefined>, what: string): Promise<T> {
    for (let i = 0; i < 240; i += 1) {
      const value = await read();
      if (value) return value;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Timed out waiting for ${what}`);
  }

  it('turns a supplier sheet into a WhatsApp draft, and Approve imports it once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const phone = `9199${Date.now().toString().slice(-8)}`;
    const link = await asSystem(() =>
      prisma.userChannelLink.create({ data: { userId: ctx.user.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber: phone, status: 'ACTIVE', verifiedAt: new Date() } }),
    );
    const tag = uniqueCode('WA').slice(-8);
    const sheet = Buffer.from(`Supplier code,Supplier name,Phone\nW1${tag},North ${tag},9840000001\nW2${tag},South ${tag},9840000002\n`);
    // Stubbed on the class, not on one instance: the workflow-engine, agent-platform and auth modules each provide their own
    // WhatsAppAdapter, and `app.get` hands back whichever the container finds first, which is not always the one the
    // conversation uses (adding a module can change which). A stub on the wrong instance lets the real Meta download run.
    const download = jest.spyOn(WhatsAppAdapter.prototype, 'downloadMedia').mockResolvedValue({ buffer: sheet, mimeType: 'text/csv' });

    const inbound = { waMessageId: `wamid.${tag}`, from: phone, kind: 'document' as const, mediaId: 'MEDIA1', mimeType: 'text/csv', filename: 'vendors.csv', caption: 'my suppliers' };
    // As the webhook calls it: with system access, to find the sender's company by their number.
    await asSystem(() => app.get(ConversationService).handleInboundFile(inbound));
    // The same delivery again (Meta retries) is ignored.
    await asSystem(() => app.get(ConversationService).handleInboundFile(inbound));

    const conversation = await asSystem(() => prisma.conversation.findFirstOrThrow({ where: { userChannelLinkId: link.id } }));
    const task = await until(
      () => asSystem(() => prisma.agentTask.findFirst({ where: { conversationId: conversation.id, type: 'data_import.confirm' }, include: { steps: true } })),
      'the WhatsApp draft',
    );
    expect(task.summary).toContain('Add 2 suppliers from vendors.csv.');
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith('MEDIA1', expect.any(Number));
    // The reply with its buttons was queued for this conversation.
    const outbound = await until(() => asSystem(() => prisma.message.findFirst({ where: { conversationId: conversation.id, direction: 'OUT' } })), 'the reply');
    expect(outbound.body).toContain('Ready to add');
    expect(await asSystem(() => prisma.agentTask.count({ where: { conversationId: conversation.id } }))).toBe(1);

    const reply = await asSystem(() => app.get(TaskFlowService).handleDecision(link, task, `approve #${task.taskNumber}`));
    expect(reply).toContain('Adding 2 suppliers from vendors.csv now.');
    const importId = (task.payload as { importId: string }).importId;
    await until(
      () => asSystem(async () => {
        const job = await prisma.importJob.findUnique({ where: { id: importId } });
        return job && ([ImportStatus.COMPLETED, ImportStatus.COMPLETED_WITH_WARNINGS] as ImportStatus[]).includes(job.status) ? job : null;
      }),
      'the import',
    );
    expect(await asSystem(() => prisma.supplier.count({ where: { companyId: ctx.companyId, supplierName: { endsWith: tag } } }))).toBe(2);
    expect(await asSystem(() => app.get(TaskFlowService).handleDecision(link, task, `approve #${task.taskNumber}`))).toMatch(/already processed/);
  });
});
