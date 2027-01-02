import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { DelayedError, Job } from 'bullmq';
import { JobFailureService } from '@/common/queues/job-failure.service';
import { MetricsService } from '@/common/observability/metrics.service';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { TenantContext } from '@/common/tenant/tenant-context';
import { DRAFT_REMINDER_JOB, LOOK_AGAIN_MS, PAPER_CLEAN_JOB, PAPER_JOB, PaperReadingService, type DraftReminderJob, type PaperCleanJob, type PaperJob, type PaperQueueJob } from '../assistant/paper-reading.service';
import { TurnStopService } from '../assistant/turn-stop.service';
import { READING_QUEUE, WhatsAppPhotoService, turnIdFor, type PhotoJob } from './whatsapp-photos.service';

type ReadingJob = Job<PhotoJob | PaperQueueJob>;

const ABOUT_PAPERS: readonly string[] = [PAPER_JOB, PAPER_CLEAN_JOB, DRAFT_REMINDER_JOB];

/**
 * Reads the photos people send on WhatsApp, and the papers the phone app sends to be read in the background. Runs as the
 * company the conversation belongs to, so row-level security bounds everything the turn reads and writes, as for a request.
 * A job that fails is tried again; after the last try the person is told plainly and can send the photos again.
 *
 * Four at a time, for both together. A reading takes 15 to 60 seconds, nearly all of it waiting for the model.
 */
@Processor(READING_QUEUE, { concurrency: 4 })
export class WhatsAppPhotoProcessor extends WorkerHost {
  private readonly logger = new Logger(WhatsAppPhotoProcessor.name);

  constructor(
    private readonly photos: WhatsAppPhotoService,
    private readonly failures: JobFailureService,
    private readonly metrics: MetricsService,
    private readonly papers: PaperReadingService,
    private readonly stops: TurnStopService,
  ) {
    super();
  }

  process(job: ReadingJob, token?: string): Promise<void> {
    if (ABOUT_PAPERS.includes(job.name)) return this.aboutPaper(job as Job<PaperQueueJob>, token);
    const { messageId } = job.data;
    return this.onceAtATime(job, token, () => runJobAsCompany(READING_QUEUE, () => this.photos.companyOf(messageId), () => this.photos.collect(messageId), this.logger));
  }

  /** The queue gives a job out again when it lost sight of a run that still goes on here: the same photos are not read and paid for by two. */
  private async onceAtATime(job: ReadingJob, token: string | undefined, run: () => Promise<void>): Promise<void> {
    const turnId = turnIdFor(job.data.messageId);
    if (this.stops.isRunning(turnId)) await this.putOff(job, new Date(Date.now() + LOOK_AGAIN_MS), token);
    const running = this.stops.begin(turnId, { mayStop: false });
    try {
      await run();
    } finally {
      running.done();
    }
  }

  /** A paper that has to wait is mostly known before its run begins to count, for its tries and for the company's figures. */
  private async aboutPaper(job: Job<PaperQueueJob>, token?: string): Promise<void> {
    const until =
      (await TenantContext.runWithSystemAccess(() => this.papers.waitUntil(job))) ?? (await runJobAsCompany(READING_QUEUE, () => job.data.companyId, () => this.runPaperJob(job), this.logger));
    if (until) await this.putOff(job, until, token);
  }

  /** When the job has to run again, or null when it is done. */
  private async runPaperJob(job: Job<PaperQueueJob>): Promise<Date | null> {
    if (job.name === PAPER_JOB) return this.papers.read(job as Job<PaperJob>);
    if (job.name === PAPER_CLEAN_JOB) await this.papers.clean(job.data as PaperCleanJob);
    else await this.papers.remind(job.data as DraftReminderJob);
    return null;
  }

  /** Ends this run and gives the job out again later. That uses up none of its tries. */
  private async putOff(job: ReadingJob, until: Date, token?: string): Promise<never> {
    await job.moveToDelayed(until.getTime(), token);
    throw new DelayedError();
  }

  @OnWorkerEvent('completed')
  onCompleted(job: ReadingJob) {
    this.metrics.bullJobDuration.labels(READING_QUEUE, String(job.name), 'completed').observe(Math.max(0, (Date.now() - (job.processedOn ?? Date.now())) / 1000));
  }

  @OnWorkerEvent('failed')
  async onFailed(job: ReadingJob, err: Error) {
    this.metrics.bullJobDuration.labels(READING_QUEUE, String(job.name), 'failed').observe(Math.max(0, (Date.now() - (job.processedOn ?? Date.now())) / 1000));
    await this.failures.record(job, err);
    this.logger.warn(`Photo reading attempt ${job.attemptsMade} failed: ${err.message}`);
    // Finished, and not put back for another try. The number of tries does not say it: the queue also gives up a job whose server
    // stopped in the middle twice, whatever tries it has left.
    if (!job.finishedOn) return;
    await this.giveUp(job).catch((e: Error) => this.logger.error(`Could not tell a person their photo failed: ${e.message}`));
  }

  private async giveUp(job: ReadingJob): Promise<void> {
    const { messageId } = job.data;
    if (job.name === PAPER_JOB) {
      const data = job.data as PaperJob;
      await runJobAsCompany(READING_QUEUE, () => data.companyId, () => this.papers.giveUp(data), this.logger);
    } else if (!ABOUT_PAPERS.includes(job.name)) {
      await runJobAsCompany(READING_QUEUE, () => this.photos.companyOf(messageId), () => this.photos.giveUp(messageId), this.logger);
    }
  }
}
