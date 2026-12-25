import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { LeaveCreditsService } from './leave-credits.service';
import { LeaveUpkeepService } from './leave-upkeep.service';

export const LEAVE_CREDITS_QUEUE = 'hr-leave-credits';
const JOB_ID = 'hr-leave-credits-hourly';
/** Every hour, because the day begins at another hour in each time zone; not on the hour, when other jobs start. */
const CRON = '50 * * * *';
/** Once a day, at night in India when the server runs in UTC. */
export const CHECK_ID = 'hr-leave-check';
const CHECK_CRON = '20 21 * * *';
/** Once after every start. */
export const RECOUNT_ID = 'hr-leave-recount';
const KEEP = { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } };

@Injectable()
export class LeaveCreditsScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(LeaveCreditsScheduler.name);

  constructor(@InjectQueue(LEAVE_CREDITS_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID, CHECK_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { pattern: CRON }, { name: JOB_ID, data: {}, opts: KEEP });
      await this.queue.upsertJobScheduler(CHECK_ID, { pattern: CHECK_CRON }, { name: CHECK_ID, data: {}, opts: KEEP });
      // At once too: there may have been no server for a while.
      await this.queue.add(JOB_ID, {}, KEEP);
      await this.queue.add(RECOUNT_ID, {}, KEEP);
    } catch (error) {
      this.logger.error(`The work on days of leave was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(LEAVE_CREDITS_QUEUE)
export class LeaveCreditsProcessor extends WorkerHost {
  constructor(
    private readonly credits: LeaveCreditsService,
    private readonly upkeep: LeaveUpkeepService,
  ) {
    super();
  }

  process({ name }: Pick<Job, 'name'>): Promise<unknown> {
    // To find the companies. The rest runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.work(name));
  }

  private work(name: string): Promise<unknown> {
    if (name === CHECK_ID) return this.upkeep.check();
    return name === RECOUNT_ID ? this.upkeep.countAgain() : this.credits.run();
  }
}
