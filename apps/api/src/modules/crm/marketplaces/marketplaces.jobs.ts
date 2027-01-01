import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { MarketplaceFetcher } from './marketplace-fetcher.service';

export const MARKETPLACE_QUEUE = 'crm-marketplaces';
const JOB_ID = 'crm-marketplaces-fetch';

@Injectable()
export class MarketplaceScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(MarketplaceScheduler.name);

  constructor(@InjectQueue(MARKETPLACE_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: 60_000 }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`Fetching from marketplaces was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** On a queue of its own: a marketplace that answers slowly holds up nothing else. */
@Processor(MARKETPLACE_QUEUE, { concurrency: 1 })
export class MarketplaceProcessor extends WorkerHost {
  constructor(private readonly fetcher: MarketplaceFetcher) {
    super();
  }

  process() {
    // To find the connections. Each is then worked on as its company.
    return TenantContext.runWithSystemAccess(() => this.fetcher.sweep());
  }
}
