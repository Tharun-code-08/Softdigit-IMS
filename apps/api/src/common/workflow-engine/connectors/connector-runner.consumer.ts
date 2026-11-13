import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConnectorExecutionStatus } from '@prisma/client';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import { redact } from '@/modules/integrations/connections.service';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { PrismaService } from '@/prisma/prisma.service';
import { EventConsumer } from '../../event-platform/event-bus';
import { EventEnvelope } from '../../event-platform/event-envelope';
import { FeatureFlagsService } from '../ops/feature-flags.service';
import { ActionRegistry } from '../plugins/action-registry';
import { executionTarget } from './execution-target';

export const CONNECTOR_EVENT = 'workflow.action-requested';

/** Connector actions a tenant may run per minute (env CONNECTOR_RATE_LIMIT_PER_MINUTE, default 60). */
export function connectorRateLimit(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.CONNECTOR_RATE_LIMIT_PER_MINUTE ?? 60);
  return Number.isInteger(n) && n > 0 ? n : 60;
}

/** Thrown to make the relay retry the event later (with its exponential backoff). */
export class ConnectorRetryLater extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConnectorRetryLater';
  }
}

type Payload = {
  workflowKey: string;
  workflowVersion: number;
  threadId: string;
  nodeKey: string;
  actionType: string;
  params?: Record<string, unknown>;
  invoiceId?: string;
  invoiceNumber?: string;
  customerId?: string;
  productId?: string;
  shopId?: string;
  syncId?: string;
};

const FINAL: ReadonlySet<ConnectorExecutionStatus> = new Set([
  ConnectorExecutionStatus.SUCCEEDED,
  ConnectorExecutionStatus.FAILED,
  ConnectorExecutionStatus.BLOCKED,
  ConnectorExecutionStatus.NOT_ENTITLED,
]);

/**
 * Runs connector actions a workflow asked for (E12, #190). For each
 * `workflow.action-requested` event, as the event's company:
 *
 * 1. Dedup: one `connector_executions` row per event; a final row means the
 *    event was already handled, so a redelivery does nothing.
 * 2. Entitlement: the company needs the platform-set `connectors` flag;
 *    otherwise the row is NOT_ENTITLED and nothing runs.
 * 3. Rate limit: at most CONNECTOR_RATE_LIMIT_PER_MINUTE per company per
 *    minute (Redis, shared by every node); over it, the event is retried later.
 * 4. Run the action. A transient failure (network, 5xx, 429) is retried by the
 *    relay with exponential backoff until it parks the event as DEAD; a blocked
 *    destination or any other failure is final and not retried.
 *
 * Every attempt updates the row: tenant, workflow and version, node, action,
 * connection and destination, correlation id, attempts and the last detail form
 * the audit trail, which the company reads at /integrations/executions (#195).
 */
@Injectable()
export class ConnectorRunnerConsumer implements EventConsumer {
  readonly name = 'connector-runner';
  private readonly logger = new Logger(ConnectorRunnerConsumer.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly actions: ActionRegistry,
    private readonly features: FeatureFlagsService,
    @Inject(REDIS_CLIENT) private readonly redis: Pick<Redis, 'incr' | 'expire'>,
  ) {}

  handles(eventType: string): boolean {
    return eventType === CONNECTOR_EVENT;
  }

  async handle(envelope: EventEnvelope): Promise<void> {
    await runJobAsCompany('connector-runner', () => envelope.companyId, () => this.run(envelope), this.logger);
  }

  private async run(envelope: EventEnvelope): Promise<void> {
    const p = envelope.payload as unknown as Payload;
    const row = await this.prisma.connectorExecution.upsert({
      where: { eventId: envelope.eventId },
      create: {
        eventId: envelope.eventId,
        companyId: envelope.companyId,
        correlationId: envelope.correlationId,
        workflowKey: p.workflowKey,
        workflowVersion: p.workflowVersion,
        threadId: p.threadId,
        nodeKey: p.nodeKey,
        actionType: p.actionType,
        ...executionTarget(p.actionType, p.params),
      },
      update: {},
    });
    if (FINAL.has(row.status)) return;

    const finish = (status: ConnectorExecutionStatus, detail: string, attempted = true) =>
      this.prisma.connectorExecution.update({
        where: { id: row.id },
        // The history is shown to the company: never a query string, which can carry a token.
        data: { status, detail: redact(detail, []), ...(attempted ? { attempts: { increment: 1 } } : {}) },
      });

    if (!(await this.features.isEnabled(envelope.companyId, 'connectors'))) {
      await finish(ConnectorExecutionStatus.NOT_ENTITLED, 'connectors are not enabled for this company', false);
      return;
    }
    if (!this.actions.isExecutable(p.actionType)) {
      await finish(ConnectorExecutionStatus.FAILED, `${p.actionType}: not executable`, false);
      return;
    }
    if (!(await this.withinRateLimit(envelope.companyId))) {
      await finish(ConnectorExecutionStatus.RETRYING, 'rate limited; retrying later', false);
      throw new ConnectorRetryLater(`connector rate limit reached for company ${envelope.companyId}`);
    }

    const result = await this.actions.execute(
      { type: p.actionType, params: p.params },
      {
        companyId: envelope.companyId,
        customerId: p.customerId,
        invoiceId: p.invoiceId,
        invoiceNumber: p.invoiceNumber,
        productId: p.productId,
        shopId: p.shopId,
        syncId: p.syncId,
        correlationId: envelope.correlationId,
        nodeKey: p.nodeKey,
        workflowKey: p.workflowKey,
        workflowVersion: p.workflowVersion,
      },
    );
    if (result.performed) {
      await finish(ConnectorExecutionStatus.SUCCEEDED, result.detail);
      return;
    }
    if (result.retryable) {
      await finish(ConnectorExecutionStatus.RETRYING, result.detail);
      throw new ConnectorRetryLater(result.detail);
    }
    const blocked = /\bblocked\b/.test(result.detail);
    await finish(blocked ? ConnectorExecutionStatus.BLOCKED : ConnectorExecutionStatus.FAILED, result.detail);
    this.logger.warn(
      `Connector ${p.actionType} ${blocked ? 'blocked' : 'failed'} for company ${envelope.companyId} ` +
        `(${p.workflowKey} v${p.workflowVersion}, node ${p.nodeKey}, correlation ${envelope.correlationId}): ${result.detail}`,
    );
  }

  /** Fixed one-minute window per company, shared across nodes through Redis. Redis down: let it through. */
  private async withinRateLimit(companyId: string): Promise<boolean> {
    const key = `connector:rl:${companyId}:${Math.floor(Date.now() / 60_000)}`;
    try {
      const n = await this.redis.incr(key);
      if (n === 1) await this.redis.expire(key, 120);
      return n <= connectorRateLimit();
    } catch (err) {
      this.logger.warn(`Connector rate limit unavailable (${(err as Error).message}); allowing`);
      return true;
    }
  }
}
