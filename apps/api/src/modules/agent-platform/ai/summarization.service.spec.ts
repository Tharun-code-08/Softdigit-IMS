import type { AiConversationRequest, AiConversationResult } from './provider/ai-provider.interface';
import { SUMMARY_PROMPT_VERSION, SummarizationService } from './summarization.service';

const result = (text: string, model?: string): AiConversationResult => ({
  text,
  usage: { inputTokens: 100, outputTokens: 20 },
  toolCallCount: 0,
  toolErrorCount: 0,
  toolRounds: 0,
  stopReason: 'end_turn',
  ...(model ? { model } : {}),
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness() {
  const rows = Array.from({ length: 14 }, (_, i) => ({
    id: `m${i + 1}`,
    direction: i % 2 ? 'OUT' : 'IN',
    body: `message ${i + 1}`,
    createdAt: new Date(Date.UTC(2026, 11, 19, 10, 0, 13 - i)),
  }));
  const prisma = {
    message: {
      count: jest.fn().mockResolvedValue(14),
      findMany: jest.fn().mockResolvedValue(rows.map((row) => ({ ...row }))),
    },
    conversation: {
      findFirst: jest.fn().mockResolvedValue({ summaryVersion: 7, userChannelLink: { userId: 'u1' } }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const provider = {
    name: 'configured-provider',
    runConversation: jest.fn(async (request: AiConversationRequest) => {
      request.onUsage?.({
        model: 'backup-model',
        provider: 'backup-provider',
        attempt: 2,
        round: 0,
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 0,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        estimated: false,
      });
      return result('- Stock was checked', 'backup-model');
    }),
  };
  const settings = { models: { reasoning: 'deepseek-chat' } };
  const usage = { check: jest.fn().mockResolvedValue({ allowed: true }), record: jest.fn().mockResolvedValue('usage-1') };
  const admission = { allowed: true, generation: 3, probeToken: 'probe-3' } as const;
  const health = {
    acquire: jest.fn().mockReturnValue(admission),
    recordSuccess: jest.fn(),
    recordFailure: jest.fn(),
  };
  const allowance = { hasRoom: jest.fn().mockResolvedValue(true) };
  const service = new SummarizationService(
    prisma as never,
    provider as never,
    { forCompany: jest.fn().mockResolvedValue(settings) } as never,
    usage as never,
    health as never,
    allowance as never,
    { gate: jest.fn().mockResolvedValue({ allowed: true, tenant: {} }), tighten: jest.fn((resolved: unknown) => resolved) } as never,
  );
  return { service, prisma, provider, rows, usage, health, admission, allowance };
}

describe('SummarizationService memory lifecycle', () => {
  afterEach(() => jest.useRealTimers());

  it('persists source provenance, the pre-call version, and the model and provider that answered', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-19T10:01:00Z'));
    const h = harness();

    await h.service.maybeSummarize('conv-1', 'c1');

    expect(h.prisma.conversation.updateMany).toHaveBeenCalledTimes(1);
    expect(h.health.acquire).toHaveBeenCalledTimes(1);
    expect(h.health.recordSuccess).toHaveBeenCalledTimes(1);
    expect(h.health.recordSuccess).toHaveBeenCalledWith('ai_provider', h.admission);
    expect(h.health.recordSuccess.mock.calls[0][1]).toBe(h.admission);
    expect(h.health.recordFailure).not.toHaveBeenCalled();
    const write = h.prisma.conversation.updateMany.mock.calls[0]![0];
    expect(write.where).toEqual({ id: 'conv-1', summaryVersion: 7, deletedAt: null });
    expect(write.data.summary).toBe('- Stock was checked');
    expect(write.data.summaryVersion).toEqual({ increment: 1 });
    expect(write.data.summaryProvenance).toEqual({
      sourceMessageIds: h.rows.slice().reverse().map((row) => row.id),
      sourceWatermark: '2026-12-19T10:00:13.000Z',
      model: 'backup-model',
      provider: 'backup-provider',
      promptVersion: SUMMARY_PROMPT_VERSION,
      generatedAt: '2026-12-19T10:01:00.000Z',
      summaryVersion: 7,
    });
  });

  it('lets only one of two overlapping summaries pass the version compare-and-swap', async () => {
    const h = harness();
    const first = deferred<AiConversationResult>();
    const second = deferred<AiConversationResult>();
    const firstStarted = deferred<void>();
    const secondStarted = deferred<void>();
    h.provider.runConversation
      .mockImplementationOnce(() => {
        firstStarted.resolve();
        return first.promise;
      })
      .mockImplementationOnce(() => {
        secondStarted.resolve();
        return second.promise;
      });
    let version = 7;
    const summaries: string[] = [];
    h.prisma.conversation.updateMany.mockImplementation(async (args) => {
      if (args.where.summaryVersion !== version) return { count: 0 };
      version += 1;
      summaries.push(args.data.summary);
      return { count: 1 };
    });

    const earlier = h.service.maybeSummarize('conv-1', 'c1');
    await firstStarted.promise;
    const later = h.service.maybeSummarize('conv-1', 'c1');
    await secondStarted.promise;
    first.resolve(result('first summary'));
    await earlier;
    second.resolve(result('late summary'));
    await later;

    expect(summaries).toEqual(['first summary']);
    expect(h.prisma.conversation.updateMany).toHaveBeenCalledTimes(2);
    await expect(h.prisma.conversation.updateMany.mock.results[1]!.value).resolves.toEqual({ count: 0 });
  });

  it('cannot recreate a summary after the conversation is deleted while the model is running', async () => {
    const h = harness();
    const response = deferred<AiConversationResult>();
    const started = deferred<void>();
    h.provider.runConversation.mockImplementationOnce(() => {
      started.resolve();
      return response.promise;
    });
    let deleted = false;
    const writes: unknown[] = [];
    h.prisma.conversation.updateMany.mockImplementation(async (args) => {
      if (deleted) return { count: 0 };
      writes.push(args.data.summaryProvenance);
      return { count: 1 };
    });

    const running = h.service.maybeSummarize('conv-1', 'c1');
    await started.promise;
    deleted = true;
    response.resolve(result('too late'));
    await running;

    expect(writes).toEqual([]);
    expect(h.prisma.conversation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'conv-1', summaryVersion: 7, deletedAt: null } }));
  });

  it('does not acquire admission for message-count or quota early exits', async () => {
    const tooEarly = harness();
    tooEarly.prisma.message.count.mockResolvedValue(13);
    await tooEarly.service.maybeSummarize('conv-1', 'c1');
    expect(tooEarly.health.acquire).not.toHaveBeenCalled();
    expect(tooEarly.provider.runConversation).not.toHaveBeenCalled();

    const quota = harness();
    quota.usage.check.mockResolvedValue({ allowed: false });
    await quota.service.maybeSummarize('conv-1', 'c1');
    expect(quota.health.acquire).not.toHaveBeenCalled();
    expect(quota.provider.runConversation).not.toHaveBeenCalled();
    expect(quota.health.recordSuccess).not.toHaveBeenCalled();
    expect(quota.health.recordFailure).not.toHaveBeenCalled();
  });

  it('keeps provider failures isolated from the caller and completes admission once', async () => {
    const h = harness();
    h.provider.runConversation.mockRejectedValueOnce(new Error('provider down'));

    await expect(h.service.maybeSummarize('conv-1', 'c1')).resolves.toBeUndefined();
    expect(h.health.acquire).toHaveBeenCalledTimes(1);
    expect(h.health.recordFailure).toHaveBeenCalledTimes(1);
    expect(h.health.recordFailure).toHaveBeenCalledWith('ai_provider', h.admission);
    expect(h.health.recordFailure.mock.calls[0][1]).toBe(h.admission);
    expect(h.health.recordSuccess).not.toHaveBeenCalled();
    expect(h.prisma.conversation.updateMany).not.toHaveBeenCalled();
  });
});
