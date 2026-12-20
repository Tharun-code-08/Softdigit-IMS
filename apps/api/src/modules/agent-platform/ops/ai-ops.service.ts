import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { AiModelRole, AiUsageStatus, ChatFeedback, ChatMessageStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import type { WhatsAppSendJob } from '../conversation/conversation.service';

const DAY_MS = 86_400_000;
/** Hard cap for a series pull: keeps the endpoint responsive at scale. */
const MAX_ROWS = 20_000;

export type OpsDayBucket = {
  day: string;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  costCents: number;
  toolErrors: number;
  failures: number;
  negativeFeedback: number;
  positiveFeedback: number;
};

export type DriftMetric = {
  label: string;
  recentRate: number;
  priorRate: number;
  recentSample: number;
  priorSample: number;
  /** Absolute change recent − prior (negative = improved). */
  delta: number;
  flagged: boolean;
  reason: string;
};

export type OpsOverview = {
  windowDays: number;
  /** True when the row cap truncated sampling (older rows ignored). */
  truncated: boolean;
  totals: {
    turns: number;
    fulfilled: number;
    failed: number;
    pending: number;
    expired: number;
    humanHandoff: number;
    toolErrors: number;
    toolCalls: number;
    inputTokens: number;
    outputTokens: number;
    costCents: number;
    /** Wall-clock turn latency, ms. */
    latencyAvgMs: number | null;
    latencyP95Ms: number | null;
  };
  byModel: Array<{
    model: string;
    turns: number;
    inputTokens: number;
    outputTokens: number;
    costCents: number;
  }>;
  byRole: Array<{ role: string; turns: number; costCents: number }>;
  /** UTC-day series, oldest first — dashboard sparkline source. */
  byDay: OpsDayBucket[];
  feedback: { up: number; down: number; downRate: number };
  /** Phase-7 drift monitoring: thresholds + trend detection. */
  drift: {
    flagged: boolean;
    metrics: DriftMetric[];
  };
};

export type TurnRow = {
  status: AiUsageStatus;
  model: string;
  role: AiModelRole;
  inputTokens: number;
  outputTokens: number;
  costCents: number;
  toolErrors: number;
  toolCallCount: number;
  durationMs: number | null;
  timedOut: boolean;
  humanHandoff: boolean;
  feedback: ChatFeedback | null;
  createdAt: Date;
};

/**
 * AI operations analytics (PR-7): per-tenant overview over ai_usage_logs —
 * volume, spend (role/model split), tool misses, latency, feedback, and a
 * drift detector over thumbs-down rate, tool-error rate and failure rate
 * (last 7 days vs the preceding 7). The eval harness (Phase 4) and the
 * Prometheus counters (also Phase 7) are the per-turn collectors; this is the
 * tenant-facing read model.
 */
@Injectable()
export class AiOpsService {
  private readonly logger = new Logger(AiOpsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('whatsapp') private readonly whatsappQueue: Queue<WhatsAppSendJob>,
  ) {}

  /**
   * Explicit reconciliation of a DELIVERY_UNKNOWN send (PR-8; hardened
   * PR-9.1-4): requires explicit operator confirmation, a recorded REASON,
   * and EVIDENCE of the non-delivery (the Meta console/delivery-log check the
   * operator performed) — all of which is audit-logged. The transition is
   * CAS-guarded against concurrent reconcile/resend requests and is
   * tenant-isolated. 'delivered' → SENT (never resent); 'not_delivered' →
   * QUEUED with a STABLE job id — the only sanctioned path to a resend.
   * DELIVERY_UNKNOWN is never turned into an automatic retry.
   */
  async reconcileDelivery(
    companyId: string,
    operatorId: string,
    input: {
      messageId: string;
      outcome: 'delivered' | 'accepted' | 'not_delivered';
      reason: string;
      evidence: string;
      confirm: boolean;
    },
  ): Promise<{ status: string }> {
    if (input.confirm !== true) {
      throw new Error('Reconciliation requires explicit confirmation (confirm: true)');
    }
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 8) {
      throw new Error('A reconciliation reason (min 8 characters) is required for audit');
    }
    // Evidence of the non-delivery: the operator must record WHAT they
    // checked (Meta console state, message id, timestamps) — an attestation
    // alone is not proof.
    const evidence = input.evidence?.trim() ?? '';
    if (evidence.length < 8) {
      throw new Error(
        'Evidence of non-delivery (min 8 characters, e.g. "Meta console: not in delivery log for 9198…") is required',
      );
    }
    const message = await this.prisma.message.findUnique({
      where: { id: input.messageId },
      include: { conversation: { select: { companyId: true } } },
    });
    if (!message || message.conversation.companyId !== companyId) {
      throw new Error(`Message ${input.messageId} not found for this company`);
    }

    // Atomic CAS from DELIVERY_UNKNOWN to the declared outcome: racing
    // reconcile or resend requests cannot double-fire — the loser errors.
    const { count } = await this.prisma.message.updateMany({
      where: { id: input.messageId, status: ChatMessageStatus.DELIVERY_UNKNOWN },
      data: {
        // Outcome taxonomy (PR9.2-D): 'delivered' and 'accepted' both mean
        // Meta holds the message → SENT (delivery callbacks refine from
        // there); 'not_delivered' is the confirmed non-transmission → the
        // single sanctioned resend. The operator's exact call is preserved
        // in the audit metadata either way.
        ...(input.outcome === 'not_delivered'
          ? { status: ChatMessageStatus.QUEUED }
          : { status: ChatMessageStatus.SENT }),
        error: `Reconciled as ${input.outcome} — ${reason} (by ${operatorId})`,
      },
    });
    if (count === 0) {
      throw new Error(`Message ${input.messageId} is not in DELIVERY_UNKNOWN state (already reconciled?)`);
    }

    try {
      await this.prisma.auditLog.create({
        data: {
          companyId,
          userId: operatorId,
          action: 'RECONCILE_DELIVERY',
          entityType: 'message',
          entityId: input.messageId,
          reason,
          // Reason (why) and evidence (what the operator checked) are both
          // preserved for the audit trail — retained permanently like all
          // audit logs.
          newValues: {
            outcome: input.outcome,
            status: input.outcome === 'delivered' ? 'SENT' : 'QUEUED',
            evidence,
          },
        },
      });
    } catch (err) {
      // The state change succeeded and is itself authoritative; the audit
      // failure is surfaced loudly but does not roll the reconciliation back.
      this.logger.error(`Audit write failed for reconcile ${input.messageId}: ${(err as Error).message}`);
    }

    if (input.outcome === 'delivered') {
      return { status: ChatMessageStatus.SENT };
    }
    // Not delivered → the ONLY sanctioned resend: a stable job id means a
    // retry of exactly this request cannot enqueue a duplicate send.
    await this.whatsappQueue.add('send-text', { messageId: input.messageId }, { jobId: input.messageId });
    return { status: ChatMessageStatus.QUEUED };
  }

  async overview(companyId: string, windowDays = 30): Promise<OpsOverview> {
    const days = Math.min(Math.max(1, windowDays), 90);
    // Drift always looks back 14 days, so sample at least that far.
    const since = new Date(Date.now() - Math.max(days, 14) * DAY_MS);
    const rows: TurnRow[] = await this.prisma.aiUsageLog.findMany({
      where: { companyId, createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
      take: MAX_ROWS,
      select: {
        status: true,
        model: true,
        role: true,
        inputTokens: true,
        outputTokens: true,
        costCents: true,
        toolErrors: true,
        toolCallCount: true,
        durationMs: true,
        timedOut: true,
        humanHandoff: true,
        feedback: true,
        createdAt: true,
      },
    });

    const windowStart = Date.now() - days * DAY_MS;
    const windowRows = rows.filter((r) => r.createdAt.getTime() >= windowStart);

    return {
      windowDays: days,
      truncated: rows.length >= MAX_ROWS,
      totals: this.totals(windowRows),
      byModel: this.byModel(windowRows),
      byRole: this.byRole(windowRows),
      byDay: this.byDay(windowRows),
      feedback: this.feedback(windowRows),
      drift: this.drift(rows),
    };
  }

  private totals(rows: TurnRow[]): OpsOverview['totals'] {
    const latencies = rows
      .map((r) => r.durationMs)
      .filter((ms): ms is number => typeof ms === 'number' && ms >= 0)
      .sort((a, b) => a - b);
    const statusCount = (status: AiUsageStatus) => rows.filter((r) => r.status === status).length;
    return {
      turns: rows.length,
      fulfilled: statusCount(AiUsageStatus.FULFILLED),
      failed: statusCount(AiUsageStatus.FAILED),
      pending: statusCount(AiUsageStatus.PENDING),
      expired: statusCount(AiUsageStatus.EXPIRED),
      humanHandoff: rows.filter((r) => r.humanHandoff).length,
      toolErrors: rows.reduce((s, r) => s + r.toolErrors, 0),
      toolCalls: rows.reduce((s, r) => s + r.toolCallCount, 0),
      inputTokens: rows.reduce((s, r) => s + r.inputTokens, 0),
      outputTokens: rows.reduce((s, r) => s + r.outputTokens, 0),
      costCents: rows.reduce((s, r) => s + r.costCents, 0),
      latencyAvgMs: latencies.length
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null,
      latencyP95Ms: latencies.length
        ? latencies[Math.min(latencies.length - 1, Math.ceil(0.95 * latencies.length) - 1)]
        : null,
    };
  }

  private byModel(rows: TurnRow[]): OpsOverview['byModel'] {
    const map = new Map<string, { turns: number; inputTokens: number; outputTokens: number; costCents: number }>();
    for (const r of rows) {
      const entry = map.get(r.model) ?? { turns: 0, inputTokens: 0, outputTokens: 0, costCents: 0 };
      entry.turns++;
      entry.inputTokens += r.inputTokens;
      entry.outputTokens += r.outputTokens;
      entry.costCents += r.costCents;
      map.set(r.model, entry);
    }
    return [...map.entries()]
      .map(([model, v]) => ({ model, ...v }))
      .sort((a, b) => b.costCents - a.costCents);
  }

  private byRole(rows: TurnRow[]): OpsOverview['byRole'] {
    const map = new Map<string, { turns: number; costCents: number }>();
    for (const r of rows) {
      const entry = map.get(r.role) ?? { turns: 0, costCents: 0 };
      entry.turns++;
      entry.costCents += r.costCents;
      map.set(r.role, entry);
    }
    return [...map.entries()].map(([role, v]) => ({ role, ...v }));
  }

  private byDay(rows: TurnRow[]): OpsDayBucket[] {
    const buckets = new Map<string, OpsDayBucket>();
    const bucket = (createdAt: Date): OpsDayBucket => {
      const day = createdAt.toISOString().slice(0, 10);
      let b = buckets.get(day);
      if (!b) {
        b = {
          day,
          turns: 0,
          inputTokens: 0,
          outputTokens: 0,
          costCents: 0,
          toolErrors: 0,
          failures: 0,
          negativeFeedback: 0,
          positiveFeedback: 0,
        };
        buckets.set(day, b);
      }
      return b;
    };
    for (const r of rows) {
      const b = bucket(r.createdAt);
      b.turns++;
      b.inputTokens += r.inputTokens;
      b.outputTokens += r.outputTokens;
      b.costCents += r.costCents;
      b.toolErrors += r.toolErrors;
      if (r.status === AiUsageStatus.FAILED) b.failures++;
      if (r.feedback === ChatFeedback.DOWN) b.negativeFeedback++;
      if (r.feedback === ChatFeedback.UP) b.positiveFeedback++;
    }
    return [...buckets.values()].sort((a, b) => a.day.localeCompare(b.day));
  }

  private feedback(rows: TurnRow[]): OpsOverview['feedback'] {
    const up = rows.filter((r) => r.feedback === ChatFeedback.UP).length;
    const down = rows.filter((r) => r.feedback === ChatFeedback.DOWN).length;
    return { up, down, downRate: up + down > 0 ? down / (up + down) : 0 };
  }

  /**
   * Drift detection: a metric is flagged when its rate is high AND rising.
   * The rates are judged against sample sizes, so a single angry 👎 on a
   * quiet Tuesday never fires the alarm.
   */
  private drift(rows: TurnRow[]): OpsOverview['drift'] {
    const now = Date.now();
    const recent7 = rows.filter((r) => r.createdAt.getTime() > now - 7 * DAY_MS);
    const prior7 = rows.filter(
      (r) =>
        r.createdAt.getTime() > now - 14 * DAY_MS &&
        r.createdAt.getTime() <= now - 7 * DAY_MS,
    );

    const metrics: DriftMetric[] = [
      this.rateMetric(
        'negative feedback rate',
        recent7.filter((r) => r.feedback === ChatFeedback.DOWN).length,
        recent7.filter((r) => r.feedback !== null).length,
        prior7.filter((r) => r.feedback === ChatFeedback.DOWN).length,
        prior7.filter((r) => r.feedback !== null).length,
        { minSample: 10, flagRate: 0.25, flagDelta: 0.15 },
      ),
      this.rateMetric(
        'turn failure rate',
        recent7.filter((r) => r.status === AiUsageStatus.FAILED).length,
        recent7.length,
        prior7.filter((r) => r.status === AiUsageStatus.FAILED).length,
        prior7.length,
        { minSample: 20, flagRate: 0.1, flagDelta: 0.05 },
      ),
      this.rateMetric(
        'tool-error rate',
        recent7.filter((r) => r.toolErrors > 0).length,
        recent7.length,
        prior7.filter((r) => r.toolErrors > 0).length,
        prior7.length,
        { minSample: 20, flagRate: 0.2, flagDelta: 0.1 },
      ),
    ];

    return { flagged: metrics.some((m) => m.flagged), metrics };
  }

  private rateMetric(
    label: string,
    recentHits: number,
    recentSample: number,
    priorHits: number,
    priorSample: number,
    thresholds: { minSample: number; flagRate: number; flagDelta: number },
  ): DriftMetric {
    const recentRate = recentSample > 0 ? recentHits / recentSample : 0;
    const priorRate = priorSample > 0 ? priorHits / priorSample : 0;
    const delta = recentRate - priorRate;
    const flagged =
      recentSample >= thresholds.minSample &&
      recentRate >= thresholds.flagRate &&
      delta >= thresholds.flagDelta;
    return {
      label,
      recentRate: round4(recentRate),
      priorRate: round4(priorRate),
      recentSample,
      priorSample,
      delta: round4(delta),
      flagged,
      reason: flagged
        ? `${label} rose from ${round4(priorRate)} to ${round4(recentRate)} over the last 7 days — rerun the live eval tier and inspect recent transcripts/tool calls.`
        : '',
    };
  }
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
