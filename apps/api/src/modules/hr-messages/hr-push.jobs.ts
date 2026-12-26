import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { HrPushService } from './hr-push.service';

/** Not the queue of the other messages: a slow answer of Firebase must not hold them up. */
export const HR_PUSH_QUEUE = 'hr-push';
const JOB_ID = 'hr-push-tick';
const EVERY_MS = 60_000;

@Injectable()
export class HrPushScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(HrPushScheduler.name);

  constructor(@InjectQueue(HR_PUSH_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY_MS }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 20 }, removeOnFail: { age: 86_400 } } });
    } catch (error) {
      this.logger.error(`The pushes to the HR app were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(HR_PUSH_QUEUE)
export class HrPushProcessor extends WorkerHost {
  constructor(private readonly pushes: HrPushService) {
    super();
  }

  process() {
    // To find the phones. The rest runs as the company of each one.
    return TenantContext.runWithSystemAccess(() => this.pushes.run());
  }
}
