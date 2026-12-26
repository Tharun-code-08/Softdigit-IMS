import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { RequestUpkeepService } from './request-upkeep.service';

export const REQUEST_UPKEEP_QUEUE = 'hr-request-upkeep';
const JOB_ID = 'hr-request-upkeep-tick';
const EVERY_MS = 10 * 60_000;

@Injectable()
export class RequestUpkeepScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(RequestUpkeepScheduler.name);

  constructor(@InjectQueue(REQUEST_UPKEEP_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY_MS }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 20 }, removeOnFail: { age: 86_400 } } });
    } catch (error) {
      this.logger.error(`The look at requests that wait was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(REQUEST_UPKEEP_QUEUE)
export class RequestUpkeepProcessor extends WorkerHost {
  constructor(private readonly upkeep: RequestUpkeepService) {
    super();
  }

  process() {
    // To find the companies. The rest runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.upkeep.run());
  }
}
