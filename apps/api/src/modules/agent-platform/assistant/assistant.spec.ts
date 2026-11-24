import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { RequestUser } from '@/common/types/request-user';
import { AiOrchestratorService, IN_APP_HISTORY_LIMIT, REPLIES } from '../ai/ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult } from '../ai/provider/ai-provider.interface';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { AssistantChatDto, AssistantController } from './assistant.controller';

const user: RequestUser = {
  id: 'u1',
  email: 'u@example.com',
  role: 'STAFF' as RequestUser['role'],
  shopId: 's1',
  companyId: 'c1',
  tenantShopIds: ['s1'],
  permissions: ['product:read', 'purchase_order:create'],
};

const settings = {
  provider: 'deepseek',
  models: { intent: 'intent-model', reasoning: 'reasoning-model', escalation: 'escalation-model' },
  featureFlags: { stock: true, sales: true, purchase: true },
  dailyRequestLimit: 100,
  monthlyTokenLimit: null,
  monthlyCostCentsLimit: null,
  systemPrompt: null,
  promptVersion: 0,
};

function harness(options?: { configured?: boolean; allowed?: boolean; fail?: boolean }) {
  const registry = new ToolRegistry();
  const stock = jest.fn().mockResolvedValue([{ productCode: 'PEN-01', totalStock: 42 }]);
  registry.register({ name: 'check_stock', description: 'stock', inputSchema: { type: 'object' }, requiredPermission: 'product:read', featureFlag: 'stock', handler: stock });
  registry.register({ name: 'sales_overview', description: 'sales', inputSchema: { type: 'object' }, requiredPermission: 'report:view', featureFlag: 'sales', handler: jest.fn() });
  const draft = jest.fn();
  registry.register({ name: 'create_purchase_order', description: 'draft a PO', inputSchema: { type: 'object' }, requiredPermission: 'purchase_order:create', featureFlag: 'purchase', confirmationRequired: true, handler: draft });

  const provider = {
    name: 'deepseek',
    isConfigured: jest.fn().mockReturnValue(options?.configured ?? true),
    runConversation: jest.fn(async (req: AiConversationRequest): Promise<AiConversationResult> => {
      if (options?.fail) throw new Error('provider down');
      const tool = await req.executeTool({ id: 't1', name: 'check_stock', input: {} });
      const refused = await req.executeTool({ id: 't2', name: 'create_purchase_order', input: {} });
      return { text: `Stock: ${tool.content} / ${refused.isError ? 'refused' : 'ran'}`, usage: { inputTokens: 100, outputTokens: 20 }, toolCallCount: 2, toolErrorCount: 1, toolRounds: 1, stopReason: 'end_turn' };
    }),
  };
  const usage = { check: jest.fn().mockResolvedValue({ allowed: options?.allowed ?? true, reason: 'daily' }), record: jest.fn().mockResolvedValue(undefined) };
  const health = { isOpen: jest.fn().mockReturnValue(false), recordSuccess: jest.fn(), recordFailure: jest.fn() };
  const service = new AiOrchestratorService(
    {} as never,
    { get: jest.fn().mockReturnValue(undefined) } as never,
    provider as never,
    registry,
    { forCompany: jest.fn().mockResolvedValue(settings) } as never,
    usage as never,
    {} as never,
    health as never,
  );
  return { service, provider, usage, stock, draft, health };
}

describe('AiOrchestratorService.respondInApp', () => {
  it('answers as the user with read tools only, and meters the turn without a conversation', async () => {
    const { service, provider, usage, stock, draft } = harness();
    const reply = await service.respondInApp(user, [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello!' }], 'How many pens?');

    expect(reply.status).toBe('ok');
    expect(reply.reply).toContain('PEN-01');
    expect(reply.reply).toContain('refused');
    const request = provider.runConversation.mock.calls[0][0];
    // Permission-filtered (no report:view) and drafting tools left out.
    expect(request.tools.map((t) => t.name)).toEqual(['check_stock']);
    expect(request.system).toContain('cannot create, change or delete');
    expect(request.history).toEqual([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello!' }]);
    expect(stock).toHaveBeenCalledWith(expect.objectContaining({ user, companyId: 'c1' }), {});
    expect(draft).not.toHaveBeenCalled();
    expect(usage.record).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', conversationId: null, inputTokens: 100, outputTokens: 20 }));
  });

  it('keeps only the most recent turns of a long history', async () => {
    const { service, provider } = harness();
    const history = Array.from({ length: IN_APP_HISTORY_LIMIT + 5 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', text: `turn ${i}` }));
    await service.respondInApp(user, history, 'next');
    const sent = provider.runConversation.mock.calls[0][0].history;
    expect(sent).toHaveLength(IN_APP_HISTORY_LIMIT);
    expect(sent[sent.length - 1].text).toBe(`turn ${IN_APP_HISTORY_LIMIT + 4}`);
  });

  it('says so when the assistant is not set up, without calling the provider', async () => {
    const { service, provider } = harness({ configured: false });
    expect(await service.respondInApp(user, [], 'hi')).toEqual({ status: 'not_configured', reply: REPLIES.notConfigured });
    expect(provider.runConversation).not.toHaveBeenCalled();
    expect(service.inAppAvailable()).toBe(false);
  });

  it("respects the company's AI quota", async () => {
    const { service, provider } = harness({ allowed: false });
    expect(await service.respondInApp(user, [], 'hi')).toEqual({ status: 'quota_reached', reply: REPLIES.quotaReached });
    expect(provider.runConversation).not.toHaveBeenCalled();
  });

  it('degrades to a friendly failure and still meters it when the provider fails', async () => {
    const { service, usage, health } = harness({ fail: true });
    expect(await service.respondInApp(user, [], 'hi')).toEqual({ status: 'failure', reply: REPLIES.failure });
    expect(health.recordFailure).toHaveBeenCalledWith('ai_provider');
    expect(usage.record).toHaveBeenCalledWith(expect.objectContaining({ conversationId: null, toolErrors: 1 }));
  });

  it('refuses users without a company', async () => {
    const { service } = harness();
    expect((await service.respondInApp({ ...user, companyId: null }, [], 'hi')).status).toBe('failure');
  });
});

describe('AssistantController', () => {
  it('passes the trimmed message and history to the orchestrator', async () => {
    const orchestrator = { respondInApp: jest.fn().mockResolvedValue({ status: 'ok', reply: 'Hi' }), inAppAvailable: jest.fn().mockReturnValue(true) };
    const controller = new AssistantController(orchestrator as never);
    await expect(controller.chat(user, { message: '  low stock?  ', history: [{ role: 'user', text: 'hi' }] })).resolves.toEqual({ status: 'ok', reply: 'Hi' });
    expect(orchestrator.respondInApp).toHaveBeenCalledWith(user, [{ role: 'user', text: 'hi' }], 'low stock?');
    expect(controller.status()).toEqual({ available: true });
  });

  it('refuses a user without a company and a blank message', async () => {
    const controller = new AssistantController({ respondInApp: jest.fn() } as never);
    await expect(controller.chat({ ...user, companyId: null }, { message: 'hi' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.chat(user, { message: '   ' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('validates the request body', async () => {
    const errors = async (body: unknown) => (await validate(plainToInstance(AssistantChatDto, body))).map((e) => e.property);
    expect(await errors({ message: 'Which products are low?' })).toEqual([]);
    expect(await errors({ message: '' })).toEqual(['message']);
    expect(await errors({ message: 'x'.repeat(2_001) })).toEqual(['message']);
    expect(await errors({ message: 'ok', history: [{ role: 'system', text: 'x' }] })).toEqual(['history']);
    expect(await errors({ message: 'ok', history: Array.from({ length: IN_APP_HISTORY_LIMIT + 1 }, () => ({ role: 'user', text: 'x' })) })).toEqual(['history']);
  });
});
