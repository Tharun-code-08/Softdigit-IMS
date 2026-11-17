import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { ModuleRef } from '@nestjs/core';
import { AuditAction } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

export const JOB_HEALTH_LIMIT = 100;

/** Readable names for the queues a company's work runs on. */
export const QUEUE_LABELS: Record<string, string> = {
  backups: 'Backups',
  'data-imports': 'Data imports',
  notifications: 'Notifications',
  exports: 'PDF exports',
  whatsapp: 'WhatsApp messages',
};

/**
 * Admin -> Background jobs (B1.5): this company's failed background jobs (after all
 * retries), newest first, and a retry for one that BullMQ still keeps. Failures not
 * tied to a company stay with platform operators.
 */
@Injectable()
export class JobHealthService {
  private readonly logger = new Logger(JobHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly audit: AuditService,
  ) {}

  private companyId(user: RequestUser): string {
    if (!user.companyId) throw new BadRequestException('Company context is required');
    return user.companyId;
  }

  async list(user: RequestUser) {
    const companyId = this.companyId(user);
    const since = new Date(Date.now() - 7 * 24 * 3600_000);
    const [failures, lastWeek] = await Promise.all([
      this.prisma.jobFailure.findMany({
        where: { companyId },
        orderBy: { failedAt: 'desc' },
        take: JOB_HEALTH_LIMIT,
        select: { id: true, queue: true, jobName: true, jobId: true, errorName: true, errorMsg: true, attempts: true, failedAt: true },
      }),
      this.prisma.jobFailure.groupBy({ by: ['queue'], where: { companyId, failedAt: { gte: since } }, _count: { _all: true } }),
    ]);
    return {
      failures: failures.map((f) => ({ ...f, queueLabel: QUEUE_LABELS[f.queue] ?? f.queue })),
      lastWeek: lastWeek.map((g) => ({ queue: g.queue, queueLabel: QUEUE_LABELS[g.queue] ?? g.queue, failed: g._count._all })),
      limit: JOB_HEALTH_LIMIT,
    };
  }

  /** Runs a failed job again, if BullMQ still keeps it and it belongs to this company. */
  async retry(user: RequestUser, failureId: string) {
    const companyId = this.companyId(user);
    const failure = await this.prisma.jobFailure.findFirst({ where: { id: failureId, companyId } });
    if (!failure) throw new NotFoundException('Failed job not found');
    if (!failure.jobId) throw new BadRequestException('This job has no id, so it cannot be run again.');
    let queue: Queue;
    try {
      queue = this.moduleRef.get<Queue>(getQueueToken(failure.queue), { strict: false });
    } catch {
      throw new BadRequestException('That kind of job cannot be run again from here.');
    }
    const job = await queue.getJob(failure.jobId);
    if (!job) throw new BadRequestException('This job is no longer kept, so it cannot be run again. Start the task again from its page.');
    const owner = job.data && typeof job.data === 'object' ? (job.data as Record<string, unknown>).companyId : undefined;
    if (typeof owner === 'string' && owner !== companyId) throw new NotFoundException('Failed job not found');
    const state = await job.getState();
    if (state !== 'failed') throw new BadRequestException(`This job is ${state}, not failed, so there is nothing to run again.`);
    await job.retry();
    await this.audit.logRequired({
      companyId,
      userId: user.id,
      action: AuditAction.UPDATE,
      entityType: 'BACKGROUND_JOB_RETRY',
      entityId: failure.id,
      newValues: { queue: failure.queue, jobId: failure.jobId },
    });
    this.logger.log(`Retried ${failure.queue} job ${failure.jobId} for company ${companyId}`);
    return { ok: true, queue: failure.queue, jobId: failure.jobId };
  }
}
