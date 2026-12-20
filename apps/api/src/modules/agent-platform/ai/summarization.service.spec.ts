import { AiModelRole, MessageDirection } from '@prisma/client';
import { SummarizationService } from './summarization.service';
import type { AiConversationRequest, AiConversationResult } from './provider/ai-provider.interface';

const resolvedSettings = {
  provider: 'deepseek',
  models: { intent: 'm', reasoning: 'm', escalation: 'm' },
  featureFlags: { stock: true, sales: true, purchase: true },
  dailyRequestLimit: null,
  monthlyTokenLimit: null,
  monthlyCostCentsLimit: null,
  systemPrompt: null,
  promptVersion: 0,
  timezone: 'UTC',
};

function turn(direction: 'IN' | 'OUT', body: string) {
  return {
    direction: direction === 'IN' ? MessageDirection.IN : MessageDirection.OUT,
    body,
    createdAt: new Date(),
  };
}

function buildHarness() {
  const conversationRow = { summary: null as string | null, summaryUpToDate: null as Date | null };
  const prisma = {
    conversation: {
      findUnique: jest.fn().mockImplementation(() => Promise.resolve(conversationRow)),
      update: jest.fn().mockImplementation((args: { where: unknown; data: Record<string, unknown> }) => {
        if (typeof args.data.summary === 'string') conversationRow.summary = args.data.summary;
        conversationRow.summaryUpToDate = args.data.summaryUpToDate as Date | null;
        return Promise.resolve({});
      }),
    },
    message: {
      findMany: jest.fn().mockResolvedValue([
        turn('IN', 'stock of rava?'),
        turn('OUT', '42 bags.'),
      ] as never),
    },
  };
  const provider = {
    name: 'test',
    isConfigured: () => true,
    runConversation: jest.fn(async (_req: AiConversationRequest): Promise<AiConversationResult> => ({
      text: '- User asked for rava stock; 42 bags.\n- Pending approval: none.',
      usage: { inputTokens: 400, outputTokens: 60 },
      toolCallCount: 0,
      toolErrorCount: 0,
      toolRounds: 0,
      stopReason: 'stop',
    })),
  };
  const settings = { forCompany: jest.fn().mockResolvedValue(resolvedSettings) };
  const usage = {
    check: jest.fn().mockResolvedValue({ allowed: true }),
    record: jest.fn().mockResolvedValue(undefined),
  };
  const health = {
    isOpen: jest.fn().mockReturnValue(false),
    recordSuccess: jest.fn().mockResolvedValue(undefined),
    recordFailure: jest.fn().mockResolvedValue(undefined),
  };

  const service = new SummarizationService(
    prisma as never,
    provider as never,
    settings as never,
    usage as never,
    health as never,
  );
  return { prisma, provider, usage, health, conversationRow, service };
}

/** The watermark keeps the trigger exact; fill the page to reach it. */
function pageOfTurns(count: number) {
  const turns = [];
  for (let i = 0; i < count; i++) turns.push(turn(i % 2 === 0 ? 'IN' : 'OUT', `turn ${i}`));
  return turns;
}

describe('SummarizationService (PR-5 hierarchical memory)', () => {
  it('skips until a full page of NEW turns exists since the watermark (#10)', async () => {
    const h = buildHarness();
    h.prisma.message.findMany.mockResolvedValue(pageOfTurns(11)); // one short
    // No watermark yet — 11 new turns is below the page size.
    await h.service.maybeSummarize('conv-1', 'c1');
    expect(h.provider.runConversation).not.toHaveBeenCalled();

    h.prisma.message.findMany.mockResolvedValue(pageOfTurns(12));
    await h.service.maybeSummarize('conv-1', 'c1');
    expect(h.provider.runConversation).toHaveBeenCalled();
  });

  it('MERGES: the current summary is an input to the provider call', async () => {
    const h = buildHarness();
    h.conversationRow.summary = '- Earlier: PO #401 drafted for 20 bags of rice.';
    h.prisma.message.findMany.mockResolvedValue(pageOfTurns(12));

    await h.service.maybeSummarize('conv-1', 'c1');

    const req = h.provider.runConversation.mock.calls[0][0] as AiConversationRequest;
    expect(req.userMessage).toContain('PO #401 drafted for 20 bags of rice');
    expect(req.system).toMatch(/MERG/i);
  });

  it('advances the watermark to the newest included turn and stores the merged summary', async () => {
    const h = buildHarness();
    h.prisma.message.findMany.mockResolvedValue(pageOfTurns(12));

    await h.service.maybeSummarize('conv-1', 'c1');

    expect(h.prisma.conversation.update).toHaveBeenCalledWith({
      where: { id: 'conv-1' },
      data: {
        summary: expect.stringContaining('rava'),
        summaryUpToDate: expect.any(Date),
      },
    });
  });

  it('respects the tenant quota and the circuit breaker before spending', async () => {
    const h = buildHarness();
    h.prisma.message.findMany.mockResolvedValue(pageOfTurns(12));
    h.usage.check.mockResolvedValue({ allowed: false, reason: 'monthly_cost' });
    await h.service.maybeSummarize('conv-1', 'c1');
    expect(h.provider.runConversation).not.toHaveBeenCalled();

    h.usage.check.mockResolvedValue({ allowed: true });
    h.health.isOpen.mockReturnValue(true);
    await h.service.maybeSummarize('conv-1', 'c1');
    expect(h.provider.runConversation).not.toHaveBeenCalled();
  });

  it('counts provider failures toward the circuit breaker (#16)', async () => {
    const h = buildHarness();
    h.prisma.message.findMany.mockResolvedValue(pageOfTurns(12));
    h.provider.runConversation.mockRejectedValue(new Error('provider down'));

    await expect(h.service.maybeSummarize('conv-1', 'c1')).resolves.toBeUndefined();
    expect(h.health.recordFailure).toHaveBeenCalledWith('ai_provider');
  });

  it('records usage for the summarization call on the fast role (PR-6 #21)', async () => {
    const h = buildHarness();
    h.prisma.message.findMany.mockResolvedValue(pageOfTurns(12));

    await h.service.maybeSummarize('conv-1', 'c1');
    expect(h.usage.record).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'c1',
        role: AiModelRole.INTENT,
        model: 'm',
        inputTokens: 400,
        outputTokens: 60,
      }),
    );
  });

  it('is a no-op for DB read failures instead of throwing to the conversation', async () => {
    const h = buildHarness();
    h.prisma.message.findMany.mockRejectedValue(new Error('db down'));
    await expect(h.service.maybeSummarize('conv-1', 'c1')).resolves.toBeUndefined();
  });
});
