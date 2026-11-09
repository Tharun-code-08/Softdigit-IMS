import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OutboxService } from '@/common/event-platform/outbox.service';
import { TenantContext } from '@/common/tenant/tenant-context';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { PrismaService } from '@/prisma/prisma.service';
import { FeatureFlagsService } from '../ops/feature-flags.service';
import { CONNECTOR_EVENT } from './connector-runner.consumer';

/** Records one run queues for one sync; a full batch makes the sync due again at once, to catch up. */
export const SYNC_BATCH = 100;
/** Syncs one dispatcher tick handles; the rest wait for the next tick. */
export const SYNCS_PER_TICK = 25;

type DueSync = {
  id: string;
  company_id: string;
  connection_id: string;
  name: string;
  path: string | null;
  body: Prisma.JsonValue | null;
  interval_minutes: number;
  version: number;
  cursor_at: Date | null;
  cursor_id: string | null;
};

/**
 * Runs scheduled syncs (E17, #195). For each due sync it queues one connector
 * webhook per invoice changed since the sync's cursor, through the outbox, and
 * moves the cursor in the same transaction: a change is queued once, and the
 * connector runner then does what it does for any webhook (entitlement, rate
 * limit, egress, OAuth, body template, retries, execution history).
 *
 * A sync row is claimed FOR UPDATE SKIP LOCKED and only while still due, so
 * several API instances never queue the same changes twice.
 */
@Injectable()
export class IntegrationSyncDispatcher {
  private readonly logger = new Logger(IntegrationSyncDispatcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly features: FeatureFlagsService,
  ) {}

  /** Handles every due sync, each as its own company. Returns how many records were queued. */
  async dispatchDue(now: Date = new Date()): Promise<number> {
    const due = await TenantContext.runWithSystemAccess(() =>
      this.prisma.integrationSync.findMany({
        where: { enabled: true, nextRunAt: { lte: now } },
        orderBy: { nextRunAt: 'asc' },
        take: SYNCS_PER_TICK,
        select: { id: true, companyId: true },
      }),
    );
    let queued = 0;
    for (const sync of due) {
      try {
        queued += await runJobAsCompany('integration-sync', () => sync.companyId, () => this.runOne(sync.id, now), this.logger);
      } catch (err) {
        // One sync's failure must not stop the others; it stays due and is tried on the next tick.
        this.logger.error(`Sync ${sync.id} of company ${sync.companyId} failed: ${(err as Error).message}`);
      }
    }
    return queued;
  }

  /** One sync, inside its company's context. */
  private async runOne(id: string, now: Date): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const [sync] = await tx.$queryRaw<DueSync[]>`
        SELECT id, company_id, connection_id, name, path, body, interval_minutes, version, cursor_at, cursor_id
        FROM integration_syncs
        WHERE id = ${id}::uuid AND enabled AND next_run_at <= ${now}
        FOR UPDATE SKIP LOCKED`;
      if (!sync) return 0;
      const later = new Date(now.getTime() + sync.interval_minutes * 60_000);
      const finish = (data: Prisma.IntegrationSyncUpdateInput) => tx.integrationSync.update({ where: { id }, data: { lastRunAt: now, ...data } });

      // Not entitled: queue nothing and keep the cursor, so the changes go once connectors are enabled.
      if (!(await this.features.isEnabled(sync.company_id, 'connectors'))) {
        await finish({ lastQueued: 0, lastDetail: 'connectors are not enabled for this company; nothing queued', nextRunAt: later });
        return 0;
      }
      const connection = await tx.integrationConnection.findUnique({ where: { id: sync.connection_id }, select: { name: true } });
      if (!connection) {
        await finish({ lastQueued: 0, lastDetail: 'its connection no longer exists; nothing queued', nextRunAt: later });
        return 0;
      }

      const after: Prisma.InvoiceHeaderWhereInput | undefined = sync.cursor_at
        ? { OR: [{ updatedAt: { gt: sync.cursor_at } }, ...(sync.cursor_id ? [{ updatedAt: sync.cursor_at, id: { gt: sync.cursor_id } }] : [])] }
        : undefined;
      const invoices = await tx.invoiceHeader.findMany({
        where: { shop: { companyId: sync.company_id }, ...(after ?? {}) },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: SYNC_BATCH,
        select: { id: true, invoiceNumber: true, customerId: true, updatedAt: true },
      });
      const params = {
        connection: connection.name,
        ...(sync.path ? { path: sync.path } : {}),
        ...(sync.body ? { body: sync.body as Record<string, unknown> } : {}),
      };
      for (const invoice of invoices) {
        await this.outbox.emit(tx, {
          eventType: CONNECTOR_EVENT,
          eventVersion: 1,
          aggregateType: 'integration-sync',
          aggregateId: sync.id,
          companyId: sync.company_id,
          payload: {
            workflowKey: `sync:${sync.name}`,
            workflowVersion: sync.version,
            // The sync is the "thread": every execution it queues points back to it.
            threadId: sync.id,
            nodeKey: sync.name,
            actionType: 'webhook',
            params,
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            customerId: invoice.customerId,
          },
        });
      }
      const last = invoices.at(-1);
      await finish({
        ...(last ? { cursorAt: last.updatedAt, cursorId: last.id } : {}),
        lastQueued: invoices.length,
        lastDetail: invoices.length ? `queued ${invoices.length} invoice(s)` : 'no changes',
        // A full batch: more may be waiting, so run again on the next tick.
        nextRunAt: invoices.length === SYNC_BATCH ? now : later,
      });
      return invoices.length;
    });
  }
}
