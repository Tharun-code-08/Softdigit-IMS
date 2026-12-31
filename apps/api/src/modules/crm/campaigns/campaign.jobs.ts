import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { CampaignSender } from './campaign-sender.service';

export const CAMPAIGN_QUEUE = 'crm-campaign-sends';
const JOB_ID = 'crm-campaign-sends-sweep';
const EVERY = 60_000;

/** The database holds who is still to be written to; this only comes round to look, one round at a time. */
@Injectable()
export class CampaignScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(CampaignScheduler.name);

  constructor(@InjectQueue(CAMPAIGN_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`Campaigns were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(CAMPAIGN_QUEUE, { concurrency: 1 })
export class CampaignProcessor extends WorkerHost {
  constructor(private readonly sender: CampaignSender) {
    super();
  }

  process() {
    // To find the companies. Each company's campaigns are sent as that company.
    return TenantContext.runWithSystemAccess(() => this.sender.sweep());
  }
}
