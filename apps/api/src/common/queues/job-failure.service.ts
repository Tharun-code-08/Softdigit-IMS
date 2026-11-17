import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { redactSensitive } from '../utils/redact';

/**
 * Records terminal BullMQ job failures (after all retries exhausted) to a
 * persistent dead-letter table for ops review.
 *
 * Workers should call `record(...)` from their `failed` listener only when
 * `job.attemptsMade >= job.opts.attempts ?? 1`, so transient retries don't
 * pollute the table.
 */
@Injectable()
export class JobFailureService {
  private readonly logger = new Logger(JobFailureService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * `companyId` ties the failure to the company the job worked for (B1.5), so its
   * admins see it; without one, a string `companyId` in the job data is used.
   */
  async record(job: Job, error: Error, companyId?: string | null): Promise<void> {
    const queue = job.queueName;
    const totalAttempts = job.opts?.attempts ?? 1;
    const isTerminal = (job.attemptsMade ?? 0) >= totalAttempts;
    if (!isTerminal) {
      return;
    }

    try {
      const existing = await this.prisma.jobFailure.findFirst({
        where: {
          queue,
          jobId: job.id ? String(job.id) : null,
          errorMsg: this.diagnostic(error?.message)?.slice(0, 2000) ?? null,
          failedAt: { gte: new Date(Date.now() - 60_000) },
        },
        select: { id: true },
      });
      if (existing) {
        return;
      }
      await this.prisma.jobFailure.create({
        data: {
          queue,
          jobName: job.name,
          jobId: job.id ? String(job.id) : null,
          data: this.toJsonSafe(job.data),
          errorName: error?.name?.slice(0, 200) ?? null,
          errorMsg: this.diagnostic(error?.message)?.slice(0, 2000) ?? null,
          stack: this.diagnostic(error?.stack)?.slice(0, 8000) ?? null,
          attempts: job.attemptsMade ?? 0,
          companyId: companyId ?? companyFromJobData(job.data),
        },
      });
    } catch {
      this.logger.error(
        `Failed to persist DLQ row for queue=${queue} job=${job.id}: storage unavailable`,
      );
    }
  }

  private toJsonSafe(value: unknown): Prisma.InputJsonValue | undefined {
    if (value === null || value === undefined) return undefined;
    try {
      return JSON.parse(JSON.stringify(redactSensitive(value))) as Prisma.InputJsonValue;
    } catch {
      return undefined;
    }
  }

  private diagnostic(value?: string): string | undefined {
    if (!value) return value;
    if (/(?:bearer|basic)\s+\S+|[?&](?:access_token|token|api_key|signature)=|https?:\/\/[^\s/@]+:[^\s/@]+@/i.test(value)) return '[REDACTED]';
    return redactSensitive(value);
  }
}

/** The company a job's data names, if any (most tenant jobs carry `companyId`). */
export function companyFromJobData(data: unknown): string | null {
  const value = data && typeof data === 'object' ? (data as Record<string, unknown>).companyId : undefined;
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : null;
}
