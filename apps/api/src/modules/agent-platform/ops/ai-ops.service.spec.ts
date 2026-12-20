import { AiModelRole, AiUsageStatus, ChatFeedback } from '@prisma/client';
import { AiOpsService } from './ai-ops.service';
import type { TurnRow } from './ai-ops.service';

function turn(overrides: Partial<TurnRow> & { createdAt: Date }): TurnRow {
  return {
    status: AiUsageStatus.FULFILLED,
    model: 'deepseek-chat',
    role: AiModelRole.REASONING,
    inputTokens: 1000,
    outputTokens: 200,
    costCents: 0,
    toolErrors: 0,
    toolCallCount: 1,
    durationMs: 900,
    timedOut: false,
    humanHandoff: false,
    feedback: null,
    ...overrides,
  } as TurnRow;
}

const DAY = 86_400_000;

function serviceWith(rows: TurnRow[]) {
  const prisma = {
    aiUsageLog: { findMany: jest.fn().mockResolvedValue(rows) },
    message: {
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const whatsappQueue = { add: jest.fn().mockResolvedValue(undefined) };
  const service = new AiOpsService(prisma as never, whatsappQueue as never);
  return { prisma, whatsappQueue, service };
}

describe('AiOpsService (PR-7)', () => {
  it('aggregates totals, per-model and per-role spend for the window', async () => {
    const now = new Date();
    const { service, prisma } = serviceWith([
      turn({ createdAt: now, model: 'strong-model', role: AiModelRole.REASONING, costCents: 12, durationMs: 800 }),
      turn({ createdAt: now, model: 'fast-model', role: AiModelRole.INTENT, costCents: 1, toolErrors: 1, durationMs: 200 }),
      turn({ createdAt: now, status: AiUsageStatus.FAILED, humanHandoff: true, costCents: 5, model: 'strong-model', role: AiModelRole.REASONING, durationMs: null }),
    ]);

    const overview = await service.overview('c1', 30);

    expect(prisma.aiUsageLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: 'c1', createdAt: expect.anything() } }),
    );
    expect(overview.totals.turns).toBe(3);
    expect(overview.totals.fulfilled).toBe(2);
    expect(overview.totals.failed).toBe(1);
    expect(overview.totals.humanHandoff).toBe(1);
    expect(overview.totals.toolErrors).toBe(1);
    expect(overview.totals.costCents).toBe(18);
    expect(overview.byModel).toEqual([
      { model: 'strong-model', turns: 2, inputTokens: 2000, outputTokens: 400, costCents: 17 },
      { model: 'fast-model', turns: 1, inputTokens: 1000, outputTokens: 200, costCents: 1 },
    ]);
    // PR-6 routing payoff: role split shows where the money goes.
    const reasoning = overview.byRole.find((r) => r.role === 'REASONING');
    expect(reasoning?.costCents).toBe(17);
    expect(overview.totals.latencyAvgMs).toBe(500);
  });

  it('buckets the day series with tokens, failures and feedback', async () => {
    const now = new Date();
    const { service } = serviceWith([
      turn({ createdAt: new Date(now.getTime() - DAY) }),
      turn({ createdAt: now, feedback: ChatFeedback.DOWN }),
      turn({ createdAt: now, status: AiUsageStatus.FAILED }),
    ]);

    const { byDay } = await service.overview('c1', 30);
    expect(byDay).toHaveLength(2);
    expect(byDay[1].day).toBe(now.toISOString().slice(0, 10));
    expect(byDay[1].turns).toBe(2);
    expect(byDay[1].failures).toBe(1);
    expect(byDay[1].negativeFeedback).toBe(1);
  });

  it('flags drift when the thumbs-down rate is high AND rising, not from noise', async () => {
    const now = Date.now();
    // Prior week: 2 of 10 negative (sample in the 8–14 day window).
    const priorDown = Array.from({ length: 2 }, () =>
      turn({ createdAt: new Date(now - 10 * DAY), feedback: ChatFeedback.DOWN }),
    );
    const priorUp = Array.from({ length: 8 }, () =>
      turn({ createdAt: new Date(now - 10 * DAY + 60_000), feedback: ChatFeedback.UP }),
    );
    // Recent week: 10 of 20 negative.
    const recentDown = Array.from({ length: 10 }, () =>
      turn({ createdAt: new Date(now - 2 * DAY), feedback: ChatFeedback.DOWN }),
    );
    const recentUp = Array.from({ length: 10 }, () =>
      turn({ createdAt: new Date(now - 2 * DAY + 60_000), feedback: ChatFeedback.UP }),
    );

    const { service } = serviceWith([...priorUp, ...priorDown, ...recentUp, ...recentDown]);
    const overview = await service.overview('c1', 7);

    const feedbackDrift = overview.drift.metrics.find((m) => m.label === 'negative feedback rate');
    // Prior week 20%, last week 50% on a 20-rating sample: flagged.
    expect(feedbackDrift?.recentRate).toBe(0.5);
    expect(feedbackDrift?.priorRate).toBe(0.2);
    expect(feedbackDrift?.flagged).toBe(true);
    expect(overview.drift.flagged).toBe(true);
  });

  it('does NOT flag small samples or improving trends', async () => {
    const now = Date.now();
    const { service } = serviceWith([
      // Recent: 2 of 3 negative — high rate, impossible sample size (n=3).
      turn({ createdAt: new Date(now - DAY), feedback: ChatFeedback.DOWN }),
      turn({ createdAt: new Date(now - 2 * DAY), feedback: ChatFeedback.DOWN }),
      turn({ createdAt: new Date(now - 3 * DAY), feedback: ChatFeedback.UP }),
      // Prior week: many positives.
      turn({ createdAt: new Date(now - 8 * DAY), feedback: ChatFeedback.UP }),
      turn({ createdAt: new Date(now - 9 * DAY), feedback: ChatFeedback.UP }),
    ]);

    const overview = await service.overview('c1', 7);
    expect(overview.drift.flagged).toBe(false);
  });

  it('computes p95 latency and reports truncation at the row cap', async () => {
    const rows = Array.from({ length: 100 }, (_, i) =>
      turn({ createdAt: new Date(Date.now() - i * 60_000), durationMs: i * 10 }),
    );
    const { prisma, service } = serviceWith(rows);
    const overview = await service.overview('c1', 30);
    expect(overview.totals.latencyP95Ms).toBe(940);
    expect(overview.truncated).toBe(false);

    prisma.aiUsageLog.findMany.mockResolvedValue(Array.from({ length: 20_000 }, () => turn({ createdAt: new Date() })));
    const capped = await service.overview('c1', 30);
    expect(capped.truncated).toBe(true);
  });

  it('is safe on an empty ledger', async () => {
    const { service } = serviceWith([]);
    const overview = await service.overview('c1', 30);
    expect(overview.totals.turns).toBe(0);
    expect(overview.totals.latencyAvgMs).toBeNull();
    expect(overview.drift.flagged).toBe(false);
    expect(overview.feedback.downRate).toBe(0);
  });

  it('clamps the window into 1..90 days for the totals, with drift still 14 days', async () => {
    const { prisma, service } = serviceWith([]);
    await service.overview('c1', 500);
    const where = prisma.aiUsageLog.findMany.mock.calls[0][0].where as { createdAt: { gte: Date } };
    // Sample window must reach at least 14 days back for drift.
    expect(Date.now() - where.createdAt.gte.getTime()).toBeGreaterThanOrEqual(14 * DAY - 1000);
    await service.overview('c1', 0);
    expect((prisma.aiUsageLog.findMany.mock.calls[1][0].where as typeof where).createdAt.gte).toBeTruthy();
  });

  describe('DELIVERY_UNKNOWN reconciliation (PR-9-D)', () => {
    function messageHarness(message: Record<string, unknown> | null, updateManyCount = 1) {
      const h = serviceWith([]);
      h.prisma.message.findUnique = jest.fn().mockResolvedValue(message);
      h.prisma.message.update = jest.fn().mockResolvedValue({});
      h.prisma.message.updateMany = jest.fn().mockResolvedValue({ count: updateManyCount });
      h.prisma.auditLog = { create: jest.fn().mockResolvedValue({}) };
      return { ...h, message };
    }

    const reconcileInput = {
      messageId: 'msg-x',
      outcome: 'delivered' as const,
      reason: 'Meta dashboard shows message delivered',
      evidence: 'Meta console: delivery table row for wamid absent',
      confirm: true,
    };

    const unknownMessage = {
      id: 'msg-x',
      status: 'DELIVERY_UNKNOWN',
      type: 'text',
      conversation: { companyId: 'c1', userChannelLink: { phoneNumber: '919999000111' } },
    };

    it('requires explicit confirmation', async () => {
      const h = messageHarness(unknownMessage);

      await expect(
        h.service.reconcileDelivery('c1', 'op-1', { ...reconcileInput, confirm: false }),
      ).rejects.toThrow(/explicit confirmation/i);
      expect(h.prisma.message.updateMany).not.toHaveBeenCalled();
      expect(h.whatsappQueue.add).not.toHaveBeenCalled();
    });

    it('requires a substantive audit reason', async () => {
      const h = messageHarness(unknownMessage);

      await expect(
        h.service.reconcileDelivery('c1', 'op-1', { ...reconcileInput, reason: 'ok' }),
      ).rejects.toThrow(/reason/);
      expect(h.prisma.message.updateMany).not.toHaveBeenCalled();
    });

    it('requires EVIDENCE of non-delivery — an attestation alone is not proof (PR9.1-4)', async () => {
      const h = messageHarness(unknownMessage);

      await expect(
        h.service.reconcileDelivery('c1', 'op-1', { ...reconcileInput, evidence: '' }),
      ).rejects.toThrow(/evidence/i);
      await expect(
        h.service.reconcileDelivery('c1', 'op-1', { ...reconcileInput, evidence: 'short' }),
      ).rejects.toThrow(/evidence/i);
      expect(h.prisma.message.updateMany).not.toHaveBeenCalled();
      expect(h.whatsappQueue.add).not.toHaveBeenCalled();
    });

    it('marks a message SENT when Meta shows it was delivered — never resent', async () => {
      const h = messageHarness(unknownMessage);
      const result = await h.service.reconcileDelivery('c1', 'op-1', reconcileInput);

      expect(h.prisma.message.updateMany).toHaveBeenCalledWith({
        where: { id: 'msg-x', status: 'DELIVERY_UNKNOWN' },
        data: expect.objectContaining({ status: 'SENT' }),
      });
      expect(h.whatsappQueue.add).not.toHaveBeenCalled();
      expect(result.status).toBe('SENT');
      // Every reconcile decision is attributable.
      expect(h.prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            companyId: 'c1',
            userId: 'op-1',
            action: 'RECONCILE_DELIVERY',
            entityId: 'msg-x',
          }),
        }),
      );
    });

    it('re-queues exactly one safe resend with a stable job id when NOT delivered', async () => {
      const h = messageHarness({ ...unknownMessage }, 1);

      const result = await h.service.reconcileDelivery('c1', 'op-1', {
        ...reconcileInput,
        outcome: 'not_delivered' as const,
        reason: 'Not in Meta delivery log after 30 minutes',
        evidence: 'Meta console: no entry for wamid in the delivery table',
      });

      expect(result.status).toBe('QUEUED');
      // Stable job id: repeating the same reconcile request cannot enqueue a
      // second send.
      expect(h.whatsappQueue.add).toHaveBeenCalledTimes(1);
      expect(h.whatsappQueue.add).toHaveBeenCalledWith(
        'send-text',
        { messageId: 'msg-x' },
        { jobId: 'msg-x' },
      );
    });

    it('protects against concurrent reconcile/resend requests (CAS loser errs)', async () => {
      const h = messageHarness(unknownMessage, 0); // CAS count 0: another request won

      await expect(
        h.service.reconcileDelivery('c1', 'op-1', reconcileInput),
      ).rejects.toThrow(/not in DELIVERY_UNKNOWN/i);
      expect(h.whatsappQueue.add).not.toHaveBeenCalled();
    });

    it('is tenant-isolated: another company cannot reconcile a foreign message', async () => {
      const h = messageHarness({
        ...unknownMessage,
        conversation: { companyId: 'OTHER-TENANT', userChannelLink: { phoneNumber: '919999000999' } },
      });

      await expect(h.service.reconcileDelivery('c1', 'op-1', reconcileInput)).rejects.toThrow(
        /not found for this company/,
      );
      expect(h.prisma.message.updateMany).not.toHaveBeenCalled();
      expect(h.whatsappQueue.add).not.toHaveBeenCalled();
    });
  });
});
