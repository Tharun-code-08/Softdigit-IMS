import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { DocumentCleanupService } from './document-cleanup.service';

export const DOCUMENT_CLEANUP_QUEUE = 'hr-document-cleanup';
const JOB_ID = 'hr-document-cleanup-daily';
/** 03:55 every night (server time). */
const CRON = '55 3 * * *';

@Injectable()
export class DocumentCleanupScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(DocumentCleanupScheduler.name);

  constructor(@InjectQueue(DOCUMENT_CLEANUP_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { pattern: CRON }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`The daily deletion of files of deleted documents was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(DOCUMENT_CLEANUP_QUEUE)
export class DocumentCleanupProcessor extends WorkerHost {
  constructor(private readonly cleanup: DocumentCleanupService) {
    super();
  }

  process() {
    // To find the companies. The deletion itself runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.cleanup.run());
  }
}
