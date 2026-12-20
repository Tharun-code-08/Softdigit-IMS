import type { Conversation, UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { AiOrchestratorService, REPLIES } from './ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult } from './provider/ai-provider.interface';
import { AiProviderTurnError } from './provider/ai-provider.interface';
import { ToolRegistry } from './tools/tool-registry';

const link = { id: 'link-1', userId: 'u1', companyId: 'c1' } as UserChannelLink;
const conversation = { id: 'conv-1', summary: null } as Conversation;

const requestUser: RequestUser = {
  id: 'u1',
  email: 'u@example.com',
  role: 'STAFF' as RequestUser['role'],
  shopId: 's1',
  companyId: 'c1',
  tenantShopIds: ['s1'],
  permissions: ['product:read'],
};

const resolvedSettings = {
  provider: 'deepseek',
  models: { intent: 'intent-model', reasoning: 'reasoning-model', escalation: 'escalation-model' },
  featureFlags: { stock: true, sales: true, purchase: true },
  dailyRequestLimit: 100,
  monthlyTokenLimit: null,
  monthlyCostCentsLimit: null,
  systemPrompt: null,
  promptVersion: 0,
  timezone: 'UTC',
};

function buildHarness(options?: {
  providerResult?: Partial<AiConversationResult>;
  providerError?: unknown;
}) {
  const registry = new ToolRegistry();
  const stockHandler = jest.fn().mockResolvedValue([{ productCode: 'PEN-01', totalStock: 42 }]);
  const badHandler = jest.fn().mockResolvedValue([]);
  registry.register({
    name: 'check_stock',
    description: 'stock',
    inputSchema: { type: 'object', properties: {} },
    requiredPermission: 'product:read',
    featureFlag: 'stock',
    handler: stockHandler,
  });
  registry.register({
    name: 'sales_overview',
    description: 'sales',
    inputSchema: { type: 'object', properties: {} },
    requiredPermission: 'report:view',
    featureFlag: 'sales',
    handler: jest.fn(),
  });

  const provider = {
    name: 'deepseek',
    isConfigured: jest.fn().mockReturnValue(true),
    runConversation: jest.fn(
      async (_req: AiConversationRequest): Promise<AiConversationResult> => ({
        text: 'There are 42 pens in stock.',
        usage: { inputTokens: 1000, outputTokens: 200 },
        toolCallCount: 1,
        toolErrorCount: 0,
        toolRounds: 1,
        stopReason: 'end_turn',
        ...options?.providerResult,
      }),
    ),
  };
  const prisma = {
    message: { findMany: jest.fn().mockResolvedValue([]) },
    agentTask: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([
        { taskNumber: 404, type: 'sales.create_invoice', status: 'COMPLETED' },
        { taskNumber: 405, type: 'purchase.create_po', status: 'CANCELLED' },
      ]),
    },
  };
  const config = { get: jest.fn().mockReturnValue(undefined) };
  const settings = { forCompany: jest.fn().mockResolvedValue(resolvedSettings) };
  const usage = {
    reserve: jest.fn().mockResolvedValue({ allowed: true }),
    complete: jest.fn().mockResolvedValue(undefined),
    fail: jest.fn().mockResolvedValue(undefined),
    record: jest.fn().mockResolvedValue(undefined),
    check: jest.fn().mockResolvedValue({ allowed: true }),
  };
  const links = { buildRequestUser: jest.fn().mockResolvedValue(requestUser) };

  const health = {
    isOpen: jest.fn().mockReturnValue(false),
    recordSuccess: jest.fn().mockResolvedValue(undefined),
    recordFailure: jest.fn().mockResolvedValue(undefined),
  };
  const metrics = {
    aiTurns: { labels: jest.fn(() => ({ inc: jest.fn() })) },
    aiToolCalls: { labels: jest.fn(() => ({ inc: jest.fn() })) },
    aiReplyFeedback: { labels: jest.fn(() => ({ inc: jest.fn() })) },
    aiCostCents: { labels: jest.fn(() => ({ inc: jest.fn() })) },
  };
  const service = new AiOrchestratorService(
    prisma as never,
    config as never,
    provider as never,
    registry,
    settings as never,
    usage as never,
    links as never,
    health as never,
    metrics as never,
  );
  return { service, provider, usage, settings, links, prisma, stockHandler, badHandler, registry, metrics };
}

describe('AiOrchestratorService.respond', () => {
  it('short-circuits with a config message when the provider has no key', async () => {
    const h = buildHarness();
    h.provider.isConfigured.mockReturnValue(false);
    await expect(h.service.respond(link, conversation, 'stock of pens')).resolves.toBe(
      REPLIES.notConfigured,
    );
    expect(h.provider.runConversation).not.toHaveBeenCalled();
    expect(h.usage.reserve).not.toHaveBeenCalled();
  });

  it('short-circuits on quota breach BEFORE any provider call', async () => {
    const h = buildHarness();
    h.usage.reserve.mockResolvedValue({ allowed: false, reason: 'daily_requests' });
    await expect(h.service.respond(link, conversation, 'stock of pens')).resolves.toBe(
      REPLIES.quotaReached,
    );
    expect(h.provider.runConversation).not.toHaveBeenCalled();
  });

  it('refuses service when the linked account is inactive', async () => {
    const h = buildHarness();
    h.links.buildRequestUser.mockResolvedValue(null);
    await expect(h.service.respond(link, conversation, 'hello')).resolves.toBe(
      REPLIES.accountInactive,
    );
    expect(h.provider.runConversation).not.toHaveBeenCalled();
  });

  it('passes only permitted+enabled tools, uses the configured reasoning model, and meters usage', async () => {
    const h = buildHarness();
    const reply = await h.service.respond(link, conversation, 'stock of pens');

    expect(reply).toBe('There are 42 pens in stock.');
    const req = h.provider.runConversation.mock.calls[0][0] as AiConversationRequest;
    expect(req.model).toBe('reasoning-model');
    // sales_overview requires report:view which the user lacks → hidden.
    expect(req.tools.map((t) => t.name)).toEqual(['check_stock']);

    // A reservation is claimed up front and finalized with actuals.
    expect(h.usage.reserve).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'c1',
        model: 'reasoning-model',
        reservedOutputTokens: expect.any(Number),
      }),
    );
    expect(h.usage.complete).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        inputTokens: 1000,
        outputTokens: 200,
        toolErrors: 0,
      }),
    );
  });

  it('dispatches tool calls through the registry with the linked user scope', async () => {
    const h = buildHarness();
    let executed: { content: string } | undefined;
    h.provider.runConversation.mockImplementation(async (req: AiConversationRequest) => {
      executed = await req.executeTool({ id: 't1', name: 'check_stock', input: { query: 'pen' } });
      return {
        text: 'done',
        usage: { inputTokens: 1, outputTokens: 1 },
        toolCallCount: 1,
        toolErrorCount: 0,
        toolRounds: 1,
        stopReason: 'end_turn',
      };
    });

    await h.service.respond(link, conversation, 'stock of pens');
    // Handlers receive the immutable per-turn ExecutionContext, and the tool
    // content is framed as untrusted data (#12).
    expect(h.stockHandler).toHaveBeenCalledWith(
      { user: requestUser, companyId: 'c1', conversationId: 'conv-1', linkId: 'link-1' },
      { query: 'pen' },
    );
    expect(executed).toBeDefined();
    expect(executed).toEqual({
      content: expect.stringContaining(JSON.stringify([{ productCode: 'PEN-01', totalStock: 42 }])),
    });
    expect(executed!.content).toMatch(/^\[TOOL RESULT/);
  });

  it('returns an error tool-result for unknown tools and permission gaps', async () => {
    const h = buildHarness();
    const results: unknown[] = [];
    h.provider.runConversation.mockImplementation(async (req: AiConversationRequest) => {
      results.push(await req.executeTool({ id: '1', name: 'nope', input: {} }));
      results.push(await req.executeTool({ id: '2', name: 'sales_overview', input: {} }));
      return {
        text: 'done',
        usage: { inputTokens: 1, outputTokens: 1 },
        toolCallCount: 2,
        toolErrorCount: 2,
        toolRounds: 1,
        stopReason: 'end_turn',
      };
    });

    await h.service.respond(link, conversation, 'anything');
    expect(results[0]).toEqual(expect.objectContaining({ isError: true }));
    expect(results[1]).toEqual(expect.objectContaining({ isError: true }));
  });

  it('degrades to a friendly failure reply and meters a handoff when the provider throws', async () => {
    const h = buildHarness();
    h.provider.runConversation.mockRejectedValue(new Error('api down'));

    await expect(h.service.respond(link, conversation, 'stock of pens')).resolves.toBe(
      REPLIES.failure,
    );
    // The reservation is finalized (FAILED), never left pending.
    expect(h.usage.fail).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ humanHandoff: true, toolErrors: 1 }),
    );
    expect(h.usage.complete).not.toHaveBeenCalled();
  });

  it('meters tokens the provider already consumed when it fails mid-turn (#4)', async () => {
    const h = buildHarness();
    h.provider.runConversation.mockRejectedValue(
      new AiProviderTurnError('DeepSeek request failed (500)', {
        usage: { inputTokens: 37_000, outputTokens: 900 },
        toolCallCount: 3,
        toolErrorCount: 0,
        toolRounds: 2,
      }),
    );

    await expect(h.service.respond(link, conversation, 'stock of pens')).resolves.toBe(
      REPLIES.failure,
    );
    // Without partial capture these tokens were recorded as zero, so the
    // monthly cost limit systematically undercounted failing turns.
    expect(h.usage.fail).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        inputTokens: 37_000,
        outputTokens: 900,
        humanHandoff: true,
      }),
    );
  });

  it('counts the tool call and turn metrics for drift monitoring (PR-7)', async () => {
    const h = buildHarness();
    await h.service.respond(link, conversation, 'stock of pens');

    // The turn succeeded and the tool result carried untrusted framing.
    expect(h.metrics.aiTurns.labels).toHaveBeenCalledWith({ outcome: 'success' });
    expect(h.metrics.aiCostCents.labels).toHaveBeenCalledWith({
      role: 'REASONING',
      model: 'reasoning-model',
    });
  });

  it('falls back to a canned line when the model returns empty text', async () => {
    const h = buildHarness({ providerResult: { text: '' } });
    await expect(h.service.respond(link, conversation, 'stock of pens')).resolves.toBe(
      REPLIES.empty,
    );
  });

  it('refuses tool calls that violate the declared schema before any handler runs (#17)', async () => {
    const h = buildHarness();
    h.registry.register({
      name: 'create_po',
      description: 'po',
      inputSchema: {
        type: 'object',
        properties: { quantity: { type: 'integer', minimum: 1 } },
        required: ['quantity'],
      },
      featureFlag: 'purchase',
      handler: h.badHandler,
    });
    let toolResult;
    h.provider.runConversation.mockImplementation(async (req: AiConversationRequest) => {
      toolResult = await req.executeTool({ id: '1', name: 'create_po', input: { quantity: 'x' } });
      return {
        text: 'done',
        usage: { inputTokens: 1, outputTokens: 1 },
        toolCallCount: 1,
        toolErrorCount: 1,
        toolRounds: 1,
        stopReason: 'end_turn',
      };
    });

    await h.service.respond(link, conversation, 'create a po');
    expect(h.badHandler).not.toHaveBeenCalled();
    expect(toolResult).toEqual(
      expect.objectContaining({
        isError: true,
        content: expect.stringContaining('Invalid arguments for tool create_po'),
      }),
    );
  });

  it('attaches the exact draft summary from THIS turn (no timestamp window) (#20)', async () => {
    const h = buildHarness();
    h.registry.register({
      name: 'create_invoice',
      description: 'invoice draft',
      inputSchema: { type: 'object', properties: {} },
      featureFlag: 'sales',
      handler: async () => ({
        task_number: 77,
        status: 'WAITING_APPROVAL',
        summary: '💳 *Invoice draft* Customer: Acme Total: ₹1,200',
      }),
    });
    h.provider.runConversation.mockImplementation(async (req: AiConversationRequest) => {
      await req.executeTool({ id: '1', name: 'create_invoice', input: {} });
      return {
        text: 'Draft created.',
        usage: { inputTokens: 1, outputTokens: 1 },
        toolCallCount: 1,
        toolErrorCount: 0,
        toolRounds: 1,
        stopReason: 'end_turn',
      };
    });

    const reply = await h.service.respond(link, conversation, 'invoice SO-1');
    expect(reply).toContain('📋 *Draft #77 — this is what you are approving:*');
    expect(reply).toContain('💳 *Invoice draft* Customer: Acme Total: ₹1,200');
  });

  it('does not duplicate the draft summary when the model relayed it verbatim (#20)', async () => {
    const h = buildHarness();
    const summary = '💳 *Invoice draft* Customer: Acme Total: ₹1,200';
    h.registry.register({
      name: 'create_invoice',
      description: 'invoice draft',
      inputSchema: { type: 'object', properties: {} },
      featureFlag: 'sales',
      handler: async () => ({ task_number: 78, status: 'WAITING_APPROVAL', summary }),
    });
    h.provider.runConversation.mockImplementation(async (req: AiConversationRequest) => {
      await req.executeTool({ id: '1', name: 'create_invoice', input: {} });
      return {
        text: summary,
        usage: { inputTokens: 1, outputTokens: 1 },
        toolCallCount: 1,
        toolErrorCount: 0,
        toolRounds: 1,
        stopReason: 'end_turn',
      };
    });

    await expect(h.service.respond(link, conversation, 'invoice SO-1')).resolves.toBe(summary);
  });

  it('pins authoritative ERP decisions into the prompt (PR-5 memory layer 3)', async () => {
    const h = buildHarness();
    await h.service.respond(link, conversation, 'stock of pens');

    const system = (h.provider.runConversation.mock.calls[0][0] as AiConversationRequest).system;
    expect(system).toMatch(/Recent ERP decisions in this conversation/);
    expect(system).toContain('Task #404 (sales.create_invoice)');
    expect(system).toContain('completed and executed');
    expect(system).toContain('Task #405 (purchase.create_po)');
    expect(system).toContain('cancelled — nothing was created');
  });

  it('replies in the user language style by default and lets tenant style win on tone only (PR-5)', async () => {
    const h = buildHarness();
    await h.service.respond(link, conversation, 'vanakkam, rice stock evlo?');

    const system = (h.provider.runConversation.mock.calls[0][0] as AiConversationRequest).system;
    // Default style mirrors the user's language/script.
    expect(system).toMatch(/Reply in the language and script the user used/);
    // And the core contract is still present first (#11).
    expect(system.indexOf('Non-negotiable rules')).toBeLessThan(system.indexOf('language and script'));
  });
});
