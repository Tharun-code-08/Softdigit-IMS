import { Processor, WorkerHost } from '@nestjs/bullmq';
import { TenantContext } from '../tenant/tenant-context';
import { StorageReconciliationService } from './storage-reconciliation.service';
import { StorageInventoryService } from './storage-inventory.service';

@Processor('tenant-storage-maintenance')
export class StorageReconciliationWorker extends WorkerHost {
  constructor(private readonly reconciliation: StorageReconciliationService, private readonly inventory: StorageInventoryService) { super(); }
  process() {
    return TenantContext.runWithSystemAccess(async () => ({ reconciliation: await this.reconciliation.reconcileBatch(), inventory: await this.inventory.scanBatch() }));
  }
}
