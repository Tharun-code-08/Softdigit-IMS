import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { TenantContext } from '../../tenant/tenant-context';
import { IntegrationSyncDispatcher } from './integration-sync.dispatcher';
import { INTEGRATION_SYNC_QUEUE } from './integration-sync.constants';

/** Runs the sync dispatch tick. */
@Processor(INTEGRATION_SYNC_QUEUE)
export class IntegrationSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(IntegrationSyncProcessor.name);

  constructor(private readonly dispatcher: IntegrationSyncDispatcher) {
    super();
  }

  /**
   * Background job with no request: system access is explicit (#239) for
   * finding due syncs across companies; the dispatcher then runs each sync as
   * its own company.
   */
  process(): Promise<void> {
    return TenantContext.runWithSystemAccess(() => this.handle());
  }

  private async handle(): Promise<void> {
    const queued = await this.dispatcher.dispatchDue();
    if (queued) this.logger.log(`Integration syncs queued ${queued} record(s)`);
  }
}
