import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { DelayedError, Job } from 'bullmq';
import { JobFailureService } from '@/common/queues/job-failure.service';
import { MetricsService } from '@/common/observability/metrics.service';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { TenantContext } from '@/common/tenant/tenant-context';
import { DRAFT_REMINDER_JOB, LOOK_AGAIN_MS, mayWait, PAPER_CLEAN_JOB, PAPER_JOB, PaperReadingService, type DraftReminderJob, type PaperCleanJob, type PaperJob, type PaperQueueJob } from '../assistant/paper-reading.service';
import { TurnStopService } from '../assistant/turn-stop.service';
import { READING_QUEUE, WhatsAppPhotoService, turnIdFor, type PhotoJob } from './whatsapp-photos.service';

type ReadingJob = Job<PhotoJob | PaperQueueJob>;

const ABOUT_PAPERS: readonly string[] = [PAPER_JOB, PAPER_CLEAN_JOB, DRAFT_REMINDER_JOB];

/**
 * Reads the photos people send on WhatsApp, and the papers the phone app sends to be read in the background. Runs as the
 * company the conversation belongs to, so row-level security bounds everything the turn reads and writes, as for a request.
 * A job that fails is tried again; after the last try the person is told plainly and can send the photos again.
 *
 * Two at a time, for both together. A reading is mostly waiting for the model, but it holds its pages in memory all that
 * time, and this process also serves the tills: when it grows too large it is started again, and every till stops.
 */
@Processor(READING_QUEUE, { concurrency: 2 })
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
    return this.photo(job as Job<PhotoJob>, token);
  }

  /**
   * The queue gives a job out again when it lost sight of a run that still goes on here: the same photos are not read and paid
   * for by two. And photos wait while another question of their person is answered, as a paper does.
   */
  private async photo(job: Job<PhotoJob>, token?: string): Promise<void> {
    const { messageId, waitingSince } = job.data;
    const turnId = turnIdFor(messageId);
    const waits = mayWait(job.data, new Date());
    const lookAgain = () => this.putOff(job, new Date(Date.now() + LOOK_AGAIN_MS), token);
    // The first run takes the photos that belong together. Later it is known before a run begins to count that it has to wait.
    if (waits && waitingSince !== undefined && (await TenantContext.runWithSystemAccess(() => this.photos.waitsStill(messageId)))) await lookAgain();
    if (this.stops.isRunning(turnId)) await lookAgain();
    const running = this.stops.begin(turnId, { mayStop: false });
    let runsAgain: boolean;
    try {
      runsAgain = await runJobAsCompany(READING_QUEUE, () => this.photos.companyOf(messageId), () => this.photos.collect(messageId, { mayWait: waits }), this.logger);
    } finally {
      running.done();
    }
    if (!runsAgain) return;
    await job.updateData({ ...job.data, waitingSince: waitingSince ?? Date.now() });
    await lookAgain();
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
