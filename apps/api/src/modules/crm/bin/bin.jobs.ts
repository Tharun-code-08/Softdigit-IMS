import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { VisitPlaces } from '../visits/visit-places.service';
import { BinService } from './bin.service';

export const BIN_QUEUE = 'crm-bin';
const JOB_ID = 'crm-bin-hourly';
const EVERY = 3_600_000;

@Injectable()
export class BinScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(BinScheduler.name);

  constructor(@InjectQueue(BIN_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`Emptying the Bin was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(BIN_QUEUE, { concurrency: 1 })
export class BinProcessor extends WorkerHost {
  constructor(
    private readonly bin: BinService,
    private readonly loyalty: LoyaltyService,
    private readonly places: VisitPlaces,
  ) {
    super();
  }

  process() {
    // To find the companies. Each company is then worked on as that company.
    return TenantContext.runWithSystemAccess(async () => {
      // First, so that nothing that fails below keeps a place longer than was promised.
      await this.places.cleanUp();
      const removed = (await this.bin.sweep()) + (await this.bin.cleanUp());
      await this.loyalty.sweep();
      return removed;
    });
  }
}
