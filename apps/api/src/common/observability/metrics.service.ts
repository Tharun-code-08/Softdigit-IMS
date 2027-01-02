import { Injectable } from '@nestjs/common';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';

export const AGENT_TURN_OUTCOMES = ['success', 'failure', 'fallback', 'refused', 'unknown'] as const;
export const AGENT_TOOL_OUTCOMES = ['success', 'failure', 'timeout', 'denied', 'unknown'] as const;
export const AGENT_TASK_STEP_OUTCOMES = ['success', 'failure', 'skipped', 'unknown'] as const;
export const OBSERVABILITY_COMPONENTS = ['metrics', 'logging', 'tracing', 'audit', 'other'] as const;
export const CIRCUIT_DEPENDENCIES = ['ai_provider', 'whatsapp_api', 'database', 'unknown'] as const;
export const CIRCUIT_TRANSITION_STATES = ['closed', 'open', 'half_open', 'unknown'] as const;

export type AgentTurnOutcome = (typeof AGENT_TURN_OUTCOMES)[number];
export type AgentToolOutcome = (typeof AGENT_TOOL_OUTCOMES)[number];
export type AgentTaskStepOutcome = (typeof AGENT_TASK_STEP_OUTCOMES)[number];
export type ObservabilityComponent = (typeof OBSERVABILITY_COMPONENTS)[number];
export type CircuitDependencyLabel = (typeof CIRCUIT_DEPENDENCIES)[number];
export type CircuitTransitionState = (typeof CIRCUIT_TRANSITION_STATES)[number];

/** Wire names are allow-listed so a model-supplied or malformed name cannot create a metric series. */
export const AGENT_TOOL_LABELS = [
  'check_stock',
  'search_products',
  'product_details',
  'barcode_lookup',
  'low_stock',
  'sales_overview',
  'top_selling',
  'reorder_advice',
  'warehouses',
  'list_suppliers',
  'list_customers',
  'list_purchase_orders',
  'list_sales_orders',
  'list_invoices',
  'get_business_profile',
  'open_record',
  'customer_dues',
  'supplier_payables',
  'returns_report',
  'gst_summary',
  'stock_movements',
  'goods_receipts',
  'goods_issues',
  'product_margins',
  'dead_stock',
  'find_leads',
  'lead_details',
  'my_follow_ups',
  'create_product',
  'update_product',
  'remove_product',
  'create_goods_issue',
  'create_goods_receipt',
  'receive_purchase_order',
  'post_goods_receipt',
  'write_off_stock',
  'create_invoice',
  'update_customer',
  'update_supplier',
  'create_supplier',
  'create_customer',
  'record_customer_payment',
  'record_supplier_payment',
  'ask_for_payment',
  'create_purchase_order',
  'confirm_purchase_order',
  'create_sales_order',
  'confirm_sales_order',
  'create_stock_transfer',
  'post_stock_transfer',
  'other',
] as const;

const turnOutcomes = new Set<string>(AGENT_TURN_OUTCOMES);
const toolOutcomes = new Set<string>(AGENT_TOOL_OUTCOMES);
const taskStepOutcomes = new Set<string>(AGENT_TASK_STEP_OUTCOMES);
const observabilityComponents = new Set<string>(OBSERVABILITY_COMPONENTS);
const circuitDependencies = new Set<string>(CIRCUIT_DEPENDENCIES);
const circuitStates = new Set<string>(CIRCUIT_TRANSITION_STATES);
const toolLabels = new Set<string>(AGENT_TOOL_LABELS);

function fixedLabel<T extends string>(value: string, vocabulary: Set<string>, fallback: T): T {
  return (vocabulary.has(value) ? value : fallback) as T;
}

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
  readonly configSnapshotIncompatible: Counter<string>;
  /** Prisma queries made outside any TenantContext, by model, operation and TENANT_CONTEXT_MODE (#239). */
  readonly prismaMissingTenantContext: Counter<string>;
  readonly agentTurnOutcomes: Counter<string>;
  readonly agentToolCalls: Counter<string>;
  readonly agentToolCallDuration: Histogram<string>;
  readonly agentTaskStepOutcomes: Counter<string>;
  readonly observabilityFailures: Counter<string>;
  readonly circuitTransitions: Counter<string>;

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

    this.configSnapshotIncompatible = new Counter({
      name: 'config_snapshot_incompatible_total',
      help: 'Config snapshots this release could not read, served from an older readable version instead',
      labelNames: ['reason'],
      registers: [this.registry],
    });

    this.prismaMissingTenantContext = new Counter({
      name: 'prisma_missing_tenant_context_total',
      help: 'Prisma queries made outside a TenantContext',
      labelNames: ['model', 'operation', 'mode'],
      registers: [this.registry],
    });

    this.agentTurnOutcomes = new Counter({
      name: 'agent_turn_outcomes_total',
      help: 'Agent turns by fixed outcome vocabulary',
      labelNames: ['outcome'],
      registers: [this.registry],
    });

    this.agentToolCalls = new Counter({
      name: 'agent_tool_calls_total',
      help: 'Agent tool calls by allow-listed tool and fixed outcome vocabulary',
      labelNames: ['tool', 'outcome'],
      registers: [this.registry],
    });

    this.agentToolCallDuration = new Histogram({
      name: 'agent_tool_call_duration_seconds',
      help: 'Agent tool call latency by allow-listed tool and fixed outcome vocabulary',
      labelNames: ['tool', 'outcome'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
      registers: [this.registry],
    });

    this.agentTaskStepOutcomes = new Counter({
      name: 'agent_task_step_outcomes_total',
      help: 'Agent task steps by fixed outcome vocabulary',
      labelNames: ['outcome'],
      registers: [this.registry],
    });

    this.observabilityFailures = new Counter({
      name: 'observability_failures_total',
      help: 'Observability pipeline failures by fixed component vocabulary',
      labelNames: ['component'],
      registers: [this.registry],
    });

    this.circuitTransitions = new Counter({
      name: 'circuit_transitions_total',
      help: 'Dependency circuit transitions by fixed dependency and state vocabularies',
      labelNames: ['dependency', 'from', 'to'],
      registers: [this.registry],
    });
  }

  recordAgentTurnOutcome(outcome: AgentTurnOutcome): void {
    const label = fixedLabel<AgentTurnOutcome>(outcome, turnOutcomes, 'unknown');
    this.agentTurnOutcomes.labels(label).inc();
  }

  /** Records the call and, when supplied with a valid duration, its latency in seconds. */
  recordAgentToolCall(tool: string, outcome: AgentToolOutcome, durationSeconds?: number): void {
    const toolLabel = fixedLabel<(typeof AGENT_TOOL_LABELS)[number]>(tool, toolLabels, 'other');
    const outcomeLabel = fixedLabel<AgentToolOutcome>(outcome, toolOutcomes, 'unknown');
    this.agentToolCalls.labels(toolLabel, outcomeLabel).inc();
    if (durationSeconds !== undefined) {
      this.observeAgentToolCallDuration(toolLabel, outcomeLabel, durationSeconds);
    }
  }

  observeAgentToolCallDuration(tool: string, outcome: AgentToolOutcome, durationSeconds: number): void {
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) return;
    const toolLabel = fixedLabel<(typeof AGENT_TOOL_LABELS)[number]>(tool, toolLabels, 'other');
    const outcomeLabel = fixedLabel<AgentToolOutcome>(outcome, toolOutcomes, 'unknown');
    this.agentToolCallDuration.labels(toolLabel, outcomeLabel).observe(durationSeconds);
  }

  recordTaskStepOutcome(outcome: AgentTaskStepOutcome): void {
    const label = fixedLabel<AgentTaskStepOutcome>(outcome, taskStepOutcomes, 'unknown');
    this.agentTaskStepOutcomes.labels(label).inc();
  }

  recordObservabilityFailure(component: ObservabilityComponent): void {
    const label = fixedLabel<ObservabilityComponent>(component, observabilityComponents, 'other');
    this.observabilityFailures.labels(label).inc();
  }

  recordCircuitTransition(
    dependency: CircuitDependencyLabel,
    from: CircuitTransitionState,
    to: CircuitTransitionState,
  ): void {
    const dependencyLabel = fixedLabel<CircuitDependencyLabel>(dependency, circuitDependencies, 'unknown');
    const fromLabel = fixedLabel<CircuitTransitionState>(from, circuitStates, 'unknown');
    const toLabel = fixedLabel<CircuitTransitionState>(to, circuitStates, 'unknown');
    this.circuitTransitions.labels(dependencyLabel, fromLabel, toLabel).inc();
  }
}
