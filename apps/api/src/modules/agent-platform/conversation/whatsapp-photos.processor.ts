import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { JobFailureService } from '@/common/queues/job-failure.service';
import { MetricsService } from '@/common/observability/metrics.service';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { READING_QUEUE, WhatsAppPhotoService, type PhotoJob } from './whatsapp-photos.service';

/**
 * Reads the photos people send on WhatsApp. Runs as the company the conversation belongs to, so row-level security
 * bounds everything the turn reads and writes, as for a request. A job that fails is tried again (three tries in all);
 * after the last one the person is told plainly and can send the photos again.
 */
@Processor(READING_QUEUE, { concurrency: 2 })
export class WhatsAppPhotoProcessor extends WorkerHost {
  private readonly logger = new Logger(WhatsAppPhotoProcessor.name);

  constructor(
    private readonly photos: WhatsAppPhotoService,
    private readonly failures: JobFailureService,
    private readonly metrics: MetricsService,
  ) {
    super();
  }

  process(job: Job<PhotoJob>): Promise<void> {
    return runJobAsCompany(
      READING_QUEUE,
      () => this.photos.companyOf(job.data.messageId),
      () => this.photos.collect(job.data.messageId),
      this.logger,
    );
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<PhotoJob>) {
    this.metrics.bullJobDuration.labels(READING_QUEUE, String(job.name), 'completed').observe(Math.max(0, (Date.now() - (job.processedOn ?? Date.now())) / 1000));
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<PhotoJob>, err: Error) {
    this.metrics.bullJobDuration.labels(READING_QUEUE, String(job.name), 'failed').observe(Math.max(0, (Date.now() - (job.processedOn ?? Date.now())) / 1000));
    await this.failures.record(job, err);
    this.logger.warn(`Photo reading attempt ${job.attemptsMade} failed: ${err.message}`);
    if (job.attemptsMade >= (job.opts.attempts ?? 1)) {
      await runJobAsCompany(READING_QUEUE, () => this.photos.companyOf(job.data.messageId), () => this.photos.giveUp(job.data.messageId), this.logger).catch((e: Error) =>
        this.logger.error(`Could not tell a person their photo failed: ${e.message}`),
      );
    }
  }
}
