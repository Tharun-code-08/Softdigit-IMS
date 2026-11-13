import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ImportStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { JobFailureService } from '../../common/queues/job-failure.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { PrismaService } from '../../prisma/prisma.service';
import { ImportCommitService } from './import-commit.service';
import { ImportRollbackService } from './import-rollback.service';
import { ImportValidationService } from './import-validation.service';
import { DataImportService, IMPORT_QUEUE, type ImportQueueJob } from './data-import.service';
import { TERMINAL_STATUSES } from './import-state';

const MAINTENANCE_ID = 'data-import-maintenance';
/** A queued stage with no progress for this long is re-queued (worker crash, lost Redis job). */
const STALE_AFTER_MS = 15 * 60_000;
/** Uploaded files of finished imports are deleted after this many days. */
const FILE_RETENTION_DAYS = Number(process.env.IMPORT_FILE_RETENTION_DAYS ?? 30);
/** Imports nobody touched for this many days before confirmation are cancelled. */
const ABANDONED_AFTER_DAYS = 7;

/**
 * Runs import validation, commits and rollbacks, each as the company that owns
 * the import (RLS applies to the worker as to a request). Retries are safe: each
 * operation re-checks the import's status under a lock before doing anything.
 */
@Processor(IMPORT_QUEUE, { concurrency: 2 })
export class DataImportProcessor extends WorkerHost {
  private readonly logger = new Logger(DataImportProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly validation: ImportValidationService,
    private readonly commits: ImportCommitService,
    private readonly rollbacks: ImportRollbackService,
    private readonly imports: DataImportService,
    private readonly failures: JobFailureService,
  ) {
    super();
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ImportQueueJob>, err: Error) {
    await this.failures.record(job, err);
    const attempts = job.opts?.attempts ?? 1;
    if (job.data.type === 'validate' && (job.attemptsMade ?? 0) >= attempts) {
      await runJobAsCompany('import validate', () => job.data.type !== 'maintenance' ? job.data.companyId : null, () => this.validation.markFailed((job.data as { importId: string }).importId, err), this.logger);
    }
  }

  async process(job: Job<ImportQueueJob>): Promise<void> {
    const data = job.data;
    if (data.type === 'maintenance') {
      await this.maintenance();
      return;
    }
    const final = (job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1);
    await runJobAsCompany(
      `import ${data.type}`,
      // The owner is read from the import itself, never trusted from the payload alone.
      async () => (await this.prisma.importJob.findUnique({ where: { id: data.importId }, select: { companyId: true } }))?.companyId,
      async () => {
        if (data.type === 'validate') await this.validation.run(data.importId);
        else if (data.type === 'commit') await this.commits.commit(data.importId, { final });
        else if (data.type === 'rollback') await this.rollbacks.execute(data.importId, data.actorId!, data.reason ?? 'Rollback');
      },
      this.logger,
    );
  }

  /** Re-queues stalled work, deletes old source files and cancels abandoned drafts. */
  async maintenance(now = new Date()): Promise<{ requeued: number; filesDeleted: number; abandoned: number }> {
    return TenantContext.runWithSystemAccess(async () => {
      let requeued = 0;
      const stale = await this.prisma.importJob.findMany({
        where: { status: { in: [ImportStatus.VALIDATING, ImportStatus.IMPORTING, ImportStatus.ROLLBACK_PENDING] }, updatedAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) } },
        select: { id: true, companyId: true, status: true, confirmedBy: true },
        take: 100,
      });
      for (const s of stale) {
        if (s.status === ImportStatus.ROLLBACK_PENDING) {
          // The actor of a lost rollback request is not known here; restore the import so it can be requested again.
          await this.prisma.importJob.updateMany({ where: { id: s.id, status: ImportStatus.ROLLBACK_PENDING }, data: { status: ImportStatus.COMPLETED, stage: 'Rollback interrupted; request it again', errorCode: 'ROLLBACK_INTERRUPTED' } });
          continue;
        }
        const type = s.status === ImportStatus.VALIDATING ? 'validate' : 'commit';
        await this.imports.enqueue({ type, importId: s.id, companyId: s.companyId }, `${type}:${s.id}:recover:${now.getTime()}`);
        requeued++;
      }

      const old = await this.prisma.importJob.findMany({
        where: { status: { in: [...TERMINAL_STATUSES] }, fileDeletedAt: null, storageKey: { not: null }, updatedAt: { lt: new Date(now.getTime() - FILE_RETENTION_DAYS * 86_400_000) } },
        select: { id: true, companyId: true, storageKey: true, fileDeletedAt: true },
        take: 200,
      });
      for (const job of old) await this.imports.deleteSourceFile(job);

      const abandoned = await this.prisma.importJob.findMany({
        where: { status: { in: [ImportStatus.DRAFT, ImportStatus.UPLOADED, ImportStatus.MAPPING_REQUIRED, ImportStatus.VALIDATION_FAILED, ImportStatus.READY_TO_IMPORT, ImportStatus.FAILED] }, updatedAt: { lt: new Date(now.getTime() - ABANDONED_AFTER_DAYS * 86_400_000) } },
        select: { id: true, companyId: true, storageKey: true, fileDeletedAt: true, status: true },
        take: 200,
      });
      for (const job of abandoned) {
        const { count } = await this.prisma.importJob.updateMany({ where: { id: job.id, status: job.status }, data: { status: ImportStatus.CANCELLED, stage: 'Cancelled after 7 days without activity', cancelledAt: now } });
        if (count) await this.imports.deleteSourceFile(job);
      }
      if (requeued || old.length || abandoned.length) this.logger.log(`Import maintenance: ${requeued} re-queued, ${old.length} files expired, ${abandoned.length} abandoned imports cancelled`);
      return { requeued, filesDeleted: old.length, abandoned: abandoned.length };
    });
  }
}

@Injectable()
export class DataImportScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(DataImportScheduler.name);

  constructor(@InjectQueue(IMPORT_QUEUE) private readonly queue: Queue<ImportQueueJob>) {}

  async onApplicationBootstrap() {
    try {
      await removeStaleJobSchedulers(this.queue, [MAINTENANCE_ID]);
      await this.queue.upsertJobScheduler(MAINTENANCE_ID, { every: 5 * 60_000 }, { name: 'maintenance', data: { type: 'maintenance' }, opts: { removeOnComplete: { age: 3_600 }, removeOnFail: { age: 86_400 } } });
    } catch (err) {
      this.logger.error(`Could not schedule import maintenance: ${(err as Error).message}`);
    }
  }
}
