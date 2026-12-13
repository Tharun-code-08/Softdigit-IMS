import type { INestApplication } from '@nestjs/common';
import { MessageDirection } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AiOrchestratorService } from '../src/modules/agent-platform/ai/ai-orchestrator.service';
import type { AiConversationRequest, AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { ConversationService } from '../src/modules/agent-platform/conversation/conversation.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { uniqueCode } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * WhatsApp text turns, end to end with row-level security on: the webhook finds the sender with system access, and
 * everything after that runs inside the linked company. Only the model is a stand-in.
 */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());

describeDb('WhatsApp text turns (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);
  beforeAll(async () => {
    app = await createE2eApp();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('reads with tools, drafts, approves and answers commands inside the linked company', async () => {
    const ctx = await seedWorkflowMasterData(app);
    const prisma = app.get(PrismaService);
    const phone = `9199${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
    await asSystem(() => prisma.userChannelLink.create({ data: { userId: ctx.user.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber: phone, status: 'ACTIVE', verifiedAt: new Date() } }));

    // The model: calls the one tool each message needs and says back what the tool returned.
    const name = `WA Supplier ${uniqueCode('')}`;
    const scopes: unknown[] = [];
    const provider: AiProvider = {
      name: 'anthropic',
      isConfigured: () => true,
      supportsAttachments: false,
      runConversation: async (request: AiConversationRequest) => {
        scopes.push(TenantContext.get());
        const drafting = request.userMessage.includes('supplier called');
        const out = await request.executeTool({ id: 'call-1', name: drafting ? 'create_supplier' : 'list_suppliers', input: drafting ? { name } : {} });
        return { text: out.content, usage: { inputTokens: 10, outputTokens: 10 }, toolCallCount: 1, toolErrorCount: out.isError ? 1 : 0, toolRounds: 1, stopReason: 'end_turn', model: request.model };
      },
    };
    (app.get(AiOrchestratorService) as unknown as { provider: AiProvider }).provider = provider;

    let n = 0;
    const say = async (text: string) => {
      const replies = () => asSystem(() => prisma.message.findMany({ where: { conversation: { companyId: ctx.companyId }, direction: MessageDirection.OUT }, orderBy: { createdAt: 'asc' } }));
      const before = (await replies()).length;
      n += 1;
      // As the webhook calls it: with system access.
      await asSystem(() => app.get(ConversationService).handleInboundText({ waMessageId: `wamid.${phone}.${n}`, from: phone, text, timestamp: new Date() }));
      for (let i = 0; i < 100; i += 1) {
        const all = await replies();
        if (all.length > before) return all.at(-1)!.body ?? '';
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`No reply to "${text}"`);
    };

    // A read tool sees this company's supplier.
    const listed = await say('who do we buy from these days?');
    expect(listed).toContain('E2E Supplier');

    // A write tool drafts, and "approve #N" runs it.
    const drafted = await say(`please add a supplier called ${name}`);
    const task = await asSystem(() => prisma.agentTask.findFirstOrThrow({ where: { companyId: ctx.companyId }, orderBy: { createdAt: 'desc' } }));
    expect(task.status).toBe('WAITING_APPROVAL');
    expect(drafted).toContain(name);
    const approved = await say(`approve #${task.taskNumber}`);
    const suppliers = await asSystem(() => prisma.supplier.findMany({ where: { supplierName: name }, select: { companyId: true } }));
    expect({ approved, suppliers }).toEqual({ approved: expect.stringMatching(/created|✅/i), suppliers: [{ companyId: ctx.companyId }] });

    // Notification commands read and write under the same scope.
    expect(await say('notifications off')).not.toMatch(/sorry|could not/i);

    expect(scopes.length).toBeGreaterThan(0);
    for (const scope of scopes) expect(scope).toMatchObject({ companyId: ctx.companyId, systemAccess: false });

    // Taps are answered from live data without the model, with buttons for their topic, and counted under row-level security.
    const asked = scopes.length;
    const lowStock = await say('low_stock');
    expect(lowStock).toMatch(/low on stock|minimum stock level/);
    expect(await say('snapshot')).toContain('📊 Business Snapshot');
    expect(scopes).toHaveLength(asked);
    const last = await asSystem(() => prisma.message.findFirstOrThrow({ where: { conversation: { companyId: ctx.companyId }, direction: MessageDirection.OUT }, orderBy: { createdAt: 'desc' } }));
    // The snapshot's own buttons, as when the model answered it.
    expect(JSON.stringify(last.payload)).toContain('Get latest');
    const counted = await asSystem(() => prisma.aiFreeAnswerLog.findMany({ where: { companyId: ctx.companyId }, select: { channel: true, key: true } }));
    expect(counted.map((r) => `${r.channel}:${r.key}`).sort()).toEqual(['WHATSAPP:low_stock', 'WHATSAPP:snapshot']);

    // "ok" to a question the assistant asked goes to the model; "ok" otherwise is just thanks.
    await asSystem(() => prisma.message.update({ where: { id: last.id }, data: { body: 'Shall I draft an order for it?' } }));
    await say('ok');
    expect(scopes.length).toBe(asked + 1);
  });
});
