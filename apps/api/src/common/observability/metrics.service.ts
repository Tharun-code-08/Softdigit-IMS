import { Injectable } from '@nestjs/common';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';

/**
 * Single Prometheus registry for the API. We avoid using the default global
 * registry so unit tests can spin up isolated services without polluting the
 * process-wide metric set.
 */
@Injectable()
export class MetricsService {
  readonly registry: Registry = new Registry();

  readonly httpRequestDuration: Histogram<string>;
  readonly bullJobDuration: Histogram<string>;
  readonly prismaQueryDuration: Histogram<string>;
  readonly httpErrors: Counter<string>;
  /** Workflow/Notification Engine: one increment per (channel, outcome) decision. */
  readonly notificationDeliveries: Counter<string>;
  /** Workflow/Notification Engine: per-event handle latency. */
  readonly notificationEngineDuration: Histogram<string>;
  /** Customer dispatch outcomes by channel + result (sent/failed/deferred/batched…). */
  readonly workflowDispatch: Counter<string>;
  /** Config resolver: Redis failures that fell through to Postgres, by operation. */
  readonly configCacheRedisErrors: Counter<string>;
  /** Prisma queries made outside any TenantContext, by model, operation and TENANT_CONTEXT_MODE (#239). */
  readonly prismaMissingTenantContext: Counter<string>;
  /** Agent Platform: assistant turn outcomes (success/failure) — drift monitoring (PR-7). */
  readonly aiTurns: Counter<string>;
  /** Agent Platform: per-tool invocation results (ok/error). Tool selection misses show here. */
  readonly aiToolCalls: Counter<string>;
  /** Agent Platform: 👍/👎 ratings collected on AI answers (PR-4). */
  readonly aiReplyFeedback: Counter<string>;
  /** Agent Platform: running spend counter in US cents, per role + model (PR-6 routing). */
  readonly aiCostCents: Counter<string>;

  constructor() {
    collectDefaultMetrics({ register: this.registry });

    this.httpRequestDuration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request latency in seconds',
      labelNames: ['route', 'method', 'status'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });

    this.bullJobDuration = new Histogram({
      name: 'bullmq_job_duration_seconds',
      help: 'BullMQ job execution latency in seconds',
      labelNames: ['queue', 'name', 'status'],
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300],
      registers: [this.registry],
    });

    this.prismaQueryDuration = new Histogram({
      name: 'prisma_query_duration_seconds',
      help: 'Prisma query latency in seconds',
      labelNames: ['model', 'action'],
      buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [this.registry],
    });

    this.httpErrors = new Counter({
      name: 'http_errors_total',
      help: 'Total count of HTTP error responses (status >= 500)',
      labelNames: ['route', 'method', 'status'],
      registers: [this.registry],
    });

    this.notificationDeliveries = new Counter({
      name: 'notification_deliveries_total',
      help: 'Workflow/Notification Engine delivery decisions by channel and outcome',
      labelNames: ['channel', 'outcome'],
      registers: [this.registry],
    });

    this.notificationEngineDuration = new Histogram({
      name: 'notification_engine_duration_seconds',
      help: 'Workflow/Notification Engine per-event handling latency in seconds',
      labelNames: ['event_type', 'status'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [this.registry],
    });

    this.workflowDispatch = new Counter({
      name: 'workflow_dispatch_total',
      help: 'Customer dunning dispatch outcomes by channel and result',
      labelNames: ['channel', 'result'],
      registers: [this.registry],
    });

    this.configCacheRedisErrors = new Counter({
      name: 'config_cache_redis_errors_total',
      help: 'Config resolver Redis errors that fell back to Postgres',
      labelNames: ['op'],
      registers: [this.registry],
    });

    this.prismaMissingTenantContext = new Counter({
      name: 'prisma_missing_tenant_context_total',
      help: 'Prisma queries made outside a TenantContext',
      labelNames: ['model', 'operation', 'mode'],
      registers: [this.registry],
    });

    this.aiTurns = new Counter({
      name: 'ai_turns_total',
      help: 'Agent Platform assistant turns by outcome',
      labelNames: ['outcome'],
      registers: [this.registry],
    });

    this.aiToolCalls = new Counter({
      name: 'ai_tool_calls_total',
      help: 'Agent Platform tool calls by tool and result (ok/error) — tool-selection misses aggregate here',
      labelNames: ['tool', 'result'],
      registers: [this.registry],
    });

    this.aiReplyFeedback = new Counter({
      name: 'ai_reply_feedback_total',
      help: 'User ratings of AI answers (up/down) collected from WhatsApp replies',
      labelNames: ['rating'],
      registers: [this.registry],
    });

    this.aiCostCents = new Counter({
      name: 'ai_cost_cents_total',
      help: 'Running AI provider spend in US cents per role and model (routing cost split)',
      labelNames: ['role', 'model'],
      registers: [this.registry],
    });
  }
}
