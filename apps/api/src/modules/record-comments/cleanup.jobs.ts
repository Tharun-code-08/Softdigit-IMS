import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { RecordCommentCleanupService } from './cleanup.service';

export const COMMENT_CLEANUP_QUEUE = 'record-comment-cleanup';
const JOB_ID = 'record-comment-cleanup-daily';
/** 04:10 every night (server time). */
const CRON = '10 4 * * *';

@Injectable()
export class RecordCommentCleanupScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(RecordCommentCleanupScheduler.name);

  constructor(@InjectQueue(COMMENT_CLEANUP_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(
        JOB_ID,
        { pattern: CRON },
        { name: JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
    } catch (error) {
      this.logger.error(`The daily clean-up of comment files was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(COMMENT_CLEANUP_QUEUE)
export class RecordCommentCleanupProcessor extends WorkerHost {
  constructor(private readonly cleanup: RecordCommentCleanupService) {
    super();
  }

  process() {
    // To find the companies. The deletion itself runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.cleanup.run());
  }
}
