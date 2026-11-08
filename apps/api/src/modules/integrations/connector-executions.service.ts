import { Injectable, NotFoundException } from '@nestjs/common';
import { ConnectorExecutionStatus, OutboxStatus, type ConnectorExecution } from '@prisma/client';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { buildMeta, prismaCursorArgs } from '../../common/utils/pagination';
import { PrismaService } from '../../prisma/prisma.service';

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
  constructor(private readonly prisma: PrismaService) {}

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

  /** The latest execution of each named connection; a connection never used has none. */
  async lastRuns(names: readonly string[]): Promise<Map<string, LastRun>> {
    const companyId = requireTenantCompanyId();
    // One indexed lookup per connection (company, connection, created_at): a company has few.
    const rows = await Promise.all(
      names.map((connection) =>
        this.prisma.connectorExecution.findFirst({
          where: { companyId, connection },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, status: true, detail: true, updatedAt: true },
        }),
      ),
    );
    const runs = new Map<string, LastRun>();
    rows.forEach((row, i) => {
      if (row) runs.set(names[i], { id: row.id, status: row.status, detail: row.detail, at: row.updatedAt });
    });
    return runs;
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
