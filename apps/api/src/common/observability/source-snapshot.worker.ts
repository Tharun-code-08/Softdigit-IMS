import { Processor, WorkerHost } from '@nestjs/bullmq';
import { TenantContext } from '../tenant/tenant-context';
import { SourceSnapshotService } from './source-snapshot.service';
import { TenantUsageService } from './tenant-usage.service';

@Processor('tenant-source-snapshots')
export class SourceSnapshotWorker extends WorkerHost {
  constructor(private readonly snapshots: SourceSnapshotService, private readonly usage: TenantUsageService) { super(); }
  process() { return TenantContext.runWithSystemAccess(async () => ({ snapshots: await this.snapshots.refreshBatch(), archived: await this.usage.retainBatch() })); }
}
