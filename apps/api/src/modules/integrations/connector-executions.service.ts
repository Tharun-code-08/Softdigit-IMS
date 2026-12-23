import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, ConnectorExecutionStatus, OutboxStatus, Prisma, type ConnectorExecution } from '@prisma/client';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { EventRelayService } from '../../common/event-platform/event-relay.service';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta, prismaCursorArgs } from '../../common/utils/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

export interface ExecutionQuery {
  readonly status?: ConnectorExecutionStatus;
  readonly connection?: string;
  readonly actionType?: string;
  readonly workflowKey?: string;
  readonly take?: number;
  readonly cursor?: string;
}

/**
 * For an execution still RETRYING: how often the relay has tried it, when it tries next, and
 * whether it gave up (parked the event as DEAD). Null for every other status.
 */
export type ExecutionRetry = { readonly attempts: number; readonly nextAttemptAt: Date | null; readonly gaveUp: boolean } | null;

/** Finished for good without succeeding: a person may run these again. */
const RETRYABLE: ReadonlySet<ConnectorExecutionStatus> = new Set([
  ConnectorExecutionStatus.FAILED,
  ConnectorExecutionStatus.BLOCKED,
  ConnectorExecutionStatus.NOT_ENTITLED,
]);

const notRetryable = (message: string) => new ConflictException({ code: 'EXECUTION_NOT_RETRYABLE', message });

/** The latest execution of a connection, shown on the connection list. */
export type LastRun = { readonly id: string; readonly status: ConnectorExecutionStatus; readonly detail: string | null; readonly at: Date };

/**
 * The company's connector execution history (E17, #195): one row per connector action a
 * workflow asked for, with its connection and destination, status, attempts and last
 * detail. Rows are read under the company's RLS context and also filtered by company,
 * so a tenant never sees another tenant's history.
 */
@Injectable()
export class ConnectorExecutionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relay: EventRelayService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ExecutionQuery) {
    const companyId = requireTenantCompanyId();
    const { take, skip, cursor } = prismaCursorArgs({ take: query.take ?? 20, cursor: query.cursor });
    const rows = await this.prisma.connectorExecution.findMany({
      where: { companyId, status: query.status, connection: query.connection, actionType: query.actionType, workflowKey: query.workflowKey },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      skip,
      cursor,
    });
    const { items, meta } = buildMeta(rows, take - 1);
    const retries = await this.retries(items);
    return { items: items.map((row) => view(row, retries)), meta };
  }

  async get(id: string) {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.connectorExecution.findFirst({ where: { id, companyId } });
    if (!row) throw new NotFoundException('Execution not found');
    return view(row, await this.retries([row]));
  }

  /**
   * Runs a finished execution again, after the cause was fixed: a connection or allowlist
   * entry added, connectors enabled, the receiving system back. Allowed for FAILED, BLOCKED
   * and NOT_ENTITLED executions, and for a RETRYING one the relay gave up on. The execution's
   * own event is delivered again, so the runner repeats every check (entitlement, rate limit,
   * egress) and the row keeps one history. The row is claimed first, so of two retries sent
   * together only one runs, and an execution that succeeded is never run again.
   */
  async retry(user: RequestUser, id: string) {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.connectorExecution.findFirst({ where: { id, companyId } });
    if (!row) throw new NotFoundException('Execution not found');
    const event = await this.prisma.outboxEvent.findUnique({ where: { eventId: row.eventId }, select: { status: true } });
    if (!event) throw notRetryable('The request this execution ran for is no longer stored, so it cannot be run again');
    const gaveUp = row.status === ConnectorExecutionStatus.RETRYING && event.status === OutboxStatus.DEAD;
    if (!RETRYABLE.has(row.status) && !gaveUp) {
      throw notRetryable(
        row.status === ConnectorExecutionStatus.RETRYING ? 'This execution is still being retried' : `A ${row.status.toLowerCase()} execution is not run again`,
      );
    }
    // Claim the row as read: a concurrent retry or run changes status, attempts or detail.
    const claimed = await this.prisma.connectorExecution.updateMany({
      where: { id, status: row.status, attempts: row.attempts, detail: row.detail },
      data: { status: ConnectorExecutionStatus.RETRYING, detail: 'retry requested' },
    });
    if (!claimed.count) throw notRetryable('This execution changed meanwhile; reload it');
    if (!(await this.relay.replay(row.eventId))) {
      // Its event was pruned in between: put the row back as it was rather than leave it waiting.
      await this.prisma.connectorExecution.updateMany({ where: { id, detail: 'retry requested' }, data: { status: row.status, detail: row.detail } });
      throw notRetryable('The request this execution ran for is no longer stored, so it cannot be run again');
    }
    await this.audit.logTenant(user, {
      action: AuditAction.CONNECTOR_RETRIED,
      entityType: 'ConnectorExecution',
      entityId: row.id,
      newValues: { actionType: row.actionType, connection: row.connection, previousStatus: row.status, attempts: row.attempts },
    });
    return this.get(id);
  }

  /** The latest execution of each named connection; a connection never used has none. */
  async lastRuns(names: readonly string[]): Promise<Map<string, LastRun>> {
    const companyId = requireTenantCompanyId();
    if (!names.length) return new Map();
    // One query, with an indexed lookup per connection inside it (company, connection, created_at).
    const rows = await this.prisma.$queryRaw<Array<{ connection: string; id: string; status: ConnectorExecutionStatus; detail: string | null; updatedAt: Date }>>(Prisma.sql`
      SELECT c.name AS connection, e.id, e.status::text AS status, e.detail, e.updated_at AS "updatedAt"
      FROM unnest(${[...new Set(names)]}::text[]) AS c(name)
      CROSS JOIN LATERAL (
        SELECT id, status, detail, updated_at FROM connector_executions
        WHERE company_id = ${companyId}::uuid AND connection = c.name
        ORDER BY created_at DESC, id DESC LIMIT 1
      ) e`);
    return new Map(rows.map((row) => [row.connection, { id: row.id, status: row.status, detail: row.detail, at: row.updatedAt }]));
  }

  /** The relay's view of executions still RETRYING, from their outbox events. */
  private async retries(rows: readonly ConnectorExecution[]): Promise<Map<string, ExecutionRetry>> {
    const eventIds = rows.filter((row) => row.status === ConnectorExecutionStatus.RETRYING).map((row) => row.eventId);
    if (!eventIds.length) return new Map();
    const events = await this.prisma.outboxEvent.findMany({
      where: { eventId: { in: eventIds } },
      select: { eventId: true, status: true, retryCount: true, nextAttemptAt: true },
    });
    return new Map(
      events.map((event) => {
        const gaveUp = event.status === OutboxStatus.DEAD;
        return [event.eventId, { attempts: event.retryCount, nextAttemptAt: gaveUp ? null : event.nextAttemptAt, gaveUp }];
      }),
    );
  }
}

function view(row: ConnectorExecution, retries: ReadonlyMap<string, ExecutionRetry>) {
  return {
    id: row.id,
    status: row.status,
    actionType: row.actionType,
    connection: row.connection,
    target: row.target,
    attempts: row.attempts,
    detail: row.detail,
    retry: row.status === ConnectorExecutionStatus.RETRYING ? (retries.get(row.eventId) ?? null) : null,
    workflow: { key: row.workflowKey, version: row.workflowVersion, nodeKey: row.nodeKey, threadId: row.threadId },
    correlationId: row.correlationId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
