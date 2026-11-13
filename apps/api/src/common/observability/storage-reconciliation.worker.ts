import { Processor, WorkerHost } from '@nestjs/bullmq';
import { TenantContext } from '../tenant/tenant-context';
import { StorageReconciliationService } from './storage-reconciliation.service';

@Processor('tenant-storage-maintenance')
export class StorageReconciliationWorker extends WorkerHost {
  constructor(private readonly reconciliation: StorageReconciliationService) { super(); }
  process() {
    return TenantContext.runWithSystemAccess(() => this.reconciliation.reconcileBatch());
  }
}
