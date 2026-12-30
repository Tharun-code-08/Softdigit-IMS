import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { BankWorker } from './bank-worker.service';

export const BANK_PAY_QUEUE = 'hr-bank-pay';
const JOB_ID = 'hr-bank-pay-tick';
const EVERY_MS = 60_000;

/** Every minute, and at once after a release. What is to be done stands in the database, so a lost job loses nothing. */
@Injectable()
export class BankQueue implements OnApplicationBootstrap {
  private readonly logger = new Logger(BankQueue.name);

  constructor(@InjectQueue(BANK_PAY_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY_MS }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 20 }, removeOnFail: { age: 86_400 } } });
    } catch (error) {
      this.logger.error(`Bank payments were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** After the transaction that released payments. */
  async begin(): Promise<void> {
    await this.queue.add('released', {}, { removeOnComplete: true, removeOnFail: { age: 86_400 } })
      .catch((error: unknown) => this.logger.warn(`Released payments wait for the next minute: ${error instanceof Error ? error.message : String(error)}`));
  }
}

@Processor(BANK_PAY_QUEUE)
export class BankProcessor extends WorkerHost {
  constructor(private readonly bank: BankWorker) {
    super();
  }

  process() {
    // To find the companies. The rest runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.bank.run());
  }
}
