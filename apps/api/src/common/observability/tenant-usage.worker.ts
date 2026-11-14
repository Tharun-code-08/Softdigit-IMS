import { Processor, WorkerHost } from '@nestjs/bullmq';
import { TenantUsageService } from './tenant-usage.service';
import { TenantContext } from '../tenant/tenant-context';
import { OperationalAlertsService } from './operational-alerts.service';

@Processor('tenant-usage')
export class TenantUsageWorker extends WorkerHost {
  constructor(private readonly usage: TenantUsageService, private readonly alerts: OperationalAlertsService) { super(); }
  process() {
    return TenantContext.runWithSystemAccess(async () => ({ aggregated: await this.usage.aggregateBatch(), released: await this.usage.expireBatch(), staleOperations: await this.usage.markStaleOperations(), alertBudgets: await this.usage.evaluateAlerts(), operationalTenants: await this.alerts.evaluate() }));
  }
}
