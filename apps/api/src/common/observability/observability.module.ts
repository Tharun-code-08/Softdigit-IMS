import { Global, Logger, Module, OnModuleInit } from '@nestjs/common';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DiscoveryModule } from '@nestjs/core';
import { WorkerInstrumentation } from './worker-instrumentation';
import { TenantStorageService } from './tenant-storage.service';
import { OperationalAlertsService } from './operational-alerts.service';
import { StorageReconciliationService } from './storage-reconciliation.service';
import { StorageReconciliationWorker } from './storage-reconciliation.worker';
import { StorageInventoryService } from './storage-inventory.service';
import { TenantActivityService } from './tenant-activity.service';
import { SourceSnapshotService } from './source-snapshot.service';
import { SourceSnapshotWorker } from './source-snapshot.worker';
import { TenantUsageService } from './tenant-usage.service';
import { TenantUsageWorker } from './tenant-usage.worker';
import { OperatorUsageController, TenantUsageController } from './tenant-usage.controller';
import { AuditModule } from '../../modules/audit/audit.module';
import { PlatformAuditService } from '../../modules/platform/platform-audit.service';
import { MetricsController } from './metrics.controller';
import { MetricsMiddleware } from './metrics.middleware';
import { MetricsService } from './metrics.service';

@Global()
@Module({
  imports: [AuditModule, DiscoveryModule, BullModule.registerQueue({ name: 'tenant-usage' }, { name: 'tenant-storage-maintenance' }, { name: 'tenant-source-snapshots' })],
  controllers: [MetricsController, TenantUsageController, OperatorUsageController],
  providers: [
    MetricsService,
    TenantUsageService, TenantUsageWorker, WorkerInstrumentation, TenantStorageService, OperationalAlertsService, StorageReconciliationService, StorageReconciliationWorker, TenantActivityService, SourceSnapshotService, SourceSnapshotWorker,
    MetricsMiddleware, StorageInventoryService,
    // The operator controller's quota and policy writes also go to the platform audit trail (release 4).
    PlatformAuditService,
  ],
  exports: [MetricsService, MetricsMiddleware, TenantUsageService, TenantStorageService],
})
export class ObservabilityModule implements OnModuleInit {
  constructor(@InjectQueue('tenant-usage') private readonly queue: Queue, @InjectQueue('tenant-storage-maintenance') private readonly storageQueue: Queue, @InjectQueue('tenant-source-snapshots') private readonly sourceQueue: Queue) {}
  async onModuleInit() {
    // Startup fails visibly if the durable processing schedule cannot be installed.
    await this.queue.upsertJobScheduler('tenant-usage-maintenance', { every: 5000 }, { name: 'aggregate-and-release', data: {}, opts: { attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 20, removeOnFail: 100 } });
    await this.storageQueue.upsertJobScheduler('tenant-storage-reconciliation', { every: 60000 }, { name: 'reconcile-storage', data: {}, opts: { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 20, removeOnFail: 100 } });
    await this.sourceQueue.upsertJobScheduler('tenant-source-reconciliation', { every: 60000 }, { name: 'refresh-source-snapshots', data: {}, opts: { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 20, removeOnFail: 100 } });
    new Logger(ObservabilityModule.name).log('Tenant usage aggregation scheduled');
  }
}
