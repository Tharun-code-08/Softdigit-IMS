import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { JobUpkeepService } from './job-upkeep.service';

export const JOB_UPKEEP_QUEUE = 'hr-job-upkeep';
const JOB_ID = 'hr-job-upkeep-hourly';
/** Every hour, because the day begins at another hour in each time zone; not on the hour, when other jobs start. */
const CRON = '35 * * * *';
const KEEP = { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } };

@Injectable()
export class JobUpkeepScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(JobUpkeepScheduler.name);

  constructor(@InjectQueue(JOB_UPKEEP_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { pattern: CRON }, { name: JOB_ID, data: {}, opts: KEEP });
      // At once too: an older server may have run until now.
      await this.queue.add(JOB_ID, {}, KEEP);
    } catch (error) {
      this.logger.error(`The hourly look at the jobs of employees was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(JOB_UPKEEP_QUEUE)
export class JobUpkeepProcessor extends WorkerHost {
  constructor(private readonly upkeep: JobUpkeepService) {
    super();
  }

  process() {
    // To find the companies. The work itself runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.upkeep.run());
  }
}
