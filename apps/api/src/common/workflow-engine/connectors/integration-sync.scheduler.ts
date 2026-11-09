import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../queue/job-schedulers';
import { INTEGRATION_SYNC_JOB_ID, INTEGRATION_SYNC_QUEUE, INTEGRATION_SYNC_TICK_MS } from './integration-sync.constants';

/** Registers the repeatable sync dispatch, as the outbox relay does (BullMQ repeatable jobs on module init). */
@Injectable()
export class IntegrationSyncScheduler {
  private readonly logger = new Logger(IntegrationSyncScheduler.name);

  constructor(@InjectQueue(INTEGRATION_SYNC_QUEUE) private readonly queue: Queue) {}

  async registerRepeatableJob(): Promise<void> {
    await removeStaleJobSchedulers(this.queue, [INTEGRATION_SYNC_JOB_ID]);
    await this.queue.upsertJobScheduler(
      INTEGRATION_SYNC_JOB_ID,
      { every: INTEGRATION_SYNC_TICK_MS },
      { name: INTEGRATION_SYNC_JOB_ID, data: {}, opts: { removeOnComplete: 20, removeOnFail: 20 } },
    );
    this.logger.log(`Scheduled integration sync dispatch every ${INTEGRATION_SYNC_TICK_MS}ms`);
  }
}
