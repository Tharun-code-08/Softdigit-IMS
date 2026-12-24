import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PunchCleanupService } from './punch-cleanup.service';

export const PUNCH_CLEANUP_QUEUE = 'hr-punch-cleanup';
const JOB_ID = 'hr-punch-cleanup-daily';
/** 03:40 every night (server time). */
const CRON = '40 3 * * *';

/** Deleting after 6 months is a promise to staff, so there is no setting that turns it off. */
@Injectable()
export class PunchCleanupScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PunchCleanupScheduler.name);

  constructor(@InjectQueue(PUNCH_CLEANUP_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { pattern: CRON }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`The daily deletion of old photos and map points was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(PUNCH_CLEANUP_QUEUE)
export class PunchCleanupProcessor extends WorkerHost {
  constructor(private readonly cleanup: PunchCleanupService) {
    super();
  }

  process() {
    // To find the companies. The deletion itself runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.cleanup.run());
  }
}
