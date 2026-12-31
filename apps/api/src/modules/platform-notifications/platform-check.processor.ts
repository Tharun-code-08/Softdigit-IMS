import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PLATFORM_CHECKS_QUEUE } from './platform-notification.constants';
import { PlatformHealthService } from './platform-health.service';
import { PlatformRevenueService } from './platform-revenue.service';
import { PrismaService } from '../../prisma/prisma.service';
import { purgeExpiredLeads } from '../platform-leads/lead-retention';
import { purgeExpiredKeys } from '../../common/utils/idempotency-cleanup';
import { TenantContext } from '../../common/tenant/tenant-context';

@Processor(PLATFORM_CHECKS_QUEUE)
export class PlatformCheckProcessor extends WorkerHost {
  private readonly logger = new Logger(PlatformCheckProcessor.name);

  constructor(
    private readonly health: PlatformHealthService,
    private readonly revenue: PlatformRevenueService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  /**
   * Background job with no request: system access is explicit rather than the
   * implicit no-context fallback (#239).
   */
  process(job: Job<{ kind: string }>) {
    return TenantContext.runWithSystemAccess(() => this.handle(job));
  }

  private async handle(job: Job<{ kind: string }>) {
    const kind = job.data?.kind ?? job.name;
    if (kind === 'health-check') {
      return this.health.runHealthChecks();
    }
    if (kind === 'revenue-milestones') {
      return this.revenue.checkRevenueMilestones();
    }
    if (kind === 'lead-retention') {
      return purgeExpiredLeads(this.prisma);
    }
    if (kind === 'save-key-cleanup') {
      return purgeExpiredKeys(this.prisma);
    }
    this.logger.warn(`Unknown platform check job: ${kind}`);
    return { skipped: true };
  }
}
