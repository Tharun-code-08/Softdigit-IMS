import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { CareSweep } from './care-sweep.service';
import { TicketDeadlines } from './ticket-deadlines.service';

export const CARE_QUEUE = 'crm-care';
const JOB_ID = 'crm-care-sweep';
const EVERY = 300_000;

@Injectable()
export class CareScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(CareScheduler.name);

  constructor(@InjectQueue(CARE_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`Care after the sale was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(CARE_QUEUE, { concurrency: 1 })
export class CareProcessor extends WorkerHost {
  constructor(
    private readonly care: CareSweep,
    private readonly tickets: TicketDeadlines,
  ) {
    super();
  }

  process() {
    // To find the companies. Each company is then worked on as that company.
    return TenantContext.runWithSystemAccess(async () => {
      await this.tickets.sweep();
      await this.care.sweep();
    });
  }
}
