import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { HrOwnerAlertsService } from './hr-owner-alerts.service';

export const HR_OWNER_ALERTS_QUEUE = 'hr-owner-alerts';
const JOB_ID = 'hr-owner-alerts-tick';
const EVERY_MS = 60_000;

/** The Owner is told of every change to staff, pay and bank details, so there is no setting on the server that turns it off. */
@Injectable()
export class HrOwnerAlertsScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(HrOwnerAlertsScheduler.name);

  constructor(@InjectQueue(HR_OWNER_ALERTS_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY_MS }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 20 }, removeOnFail: { age: 86_400 } } });
    } catch (error) {
      this.logger.error(`The notices to the Owner about staff, pay and bank details were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** Two at once: while one run is still sending emails, the next one tells what is new in the app. */
@Processor(HR_OWNER_ALERTS_QUEUE, { concurrency: 2 })
export class HrOwnerAlertsProcessor extends WorkerHost {
  constructor(private readonly alerts: HrOwnerAlertsService) {
    super();
  }

  process() {
    // To find the companies. The rest runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.alerts.run());
  }
}
