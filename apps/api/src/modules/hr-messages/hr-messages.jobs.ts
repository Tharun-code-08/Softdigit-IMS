import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { HrWaitingService } from './hr-waiting.service';

export const HR_MESSAGES_QUEUE = 'hr-messages';
const JOB_ID = 'hr-messages-tick';
const EVERY_MS = 60_000;

@Injectable()
export class HrMessagesScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(HrMessagesScheduler.name);

  constructor(@InjectQueue(HR_MESSAGES_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY_MS }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 20 }, removeOnFail: { age: 86_400 } } });
    } catch (error) {
      this.logger.error(`The messages about what waits in HR were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(HR_MESSAGES_QUEUE)
export class HrMessagesProcessor extends WorkerHost {
  constructor(private readonly waiting: HrWaitingService) {
    super();
  }

  process() {
    // To find the companies. The rest runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.waiting.run());
  }
}
