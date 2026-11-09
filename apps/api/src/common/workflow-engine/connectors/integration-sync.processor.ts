import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { IntegrationSyncDispatcher } from './integration-sync.dispatcher';
import { INTEGRATION_SYNC_QUEUE } from './integration-sync.constants';

/** Runs the sync dispatch tick. The dispatcher scopes each sync to its own company (#239). */
@Processor(INTEGRATION_SYNC_QUEUE)
export class IntegrationSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(IntegrationSyncProcessor.name);

  constructor(private readonly dispatcher: IntegrationSyncDispatcher) {
    super();
  }

  async process(): Promise<void> {
    const queued = await this.dispatcher.dispatchDue();
    if (queued) this.logger.log(`Integration syncs queued ${queued} record(s)`);
  }
}
