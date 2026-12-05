import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '../tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { cutoff, retentionConfig } from './data-retention';

/** How often a server runs retention at most; the scheduled health check calls it every few minutes. */
const RUN_EVERY_MS = 6 * 3_600_000;

/** Deletes expired job failures and, when configured, expired tenant audit logs. Counts are logged; no row content. */
@Injectable()
export class DataRetentionService {
  private readonly logger = new Logger(DataRetentionService.name);
  private lastRun = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Runs when due (`force` skips the 6-hour spacing). Never throws. */
  async runIfDue(now = new Date(), force = false): Promise<{ jobFailures: number; auditLogs: number | null } | null> {
    if (!force && now.getTime() - this.lastRun < RUN_EVERY_MS) return null;
    this.lastRun = now.getTime();
    const cfg = retentionConfig(this.config);
    try {
      const jobs = await TenantContext.runWithSystemAccess(() => this.prisma.jobFailure.deleteMany({ where: { failedAt: { lt: cutoff(now, cfg.jobFailureDays) } } }));
      let audits: number | null = null;
      if (cfg.auditLogDays !== null) {
        const days = cfg.auditLogDays;
        audits = (await TenantContext.runWithSystemAccess(() => this.prisma.auditLog.deleteMany({ where: { createdAt: { lt: cutoff(now, days) } } }))).count;
      }
      if (jobs.count || audits) this.logger.log(`Retention: deleted ${jobs.count} job failures${audits !== null ? ` and ${audits} audit log rows` : ''}`);
      return { jobFailures: jobs.count, auditLogs: audits };
    } catch (error) {
      this.logger.warn(`Retention did not run: ${(error as Error).message}`);
      return null;
    }
  }
}

@Global()
@Module({ providers: [DataRetentionService], exports: [DataRetentionService] })
export class DataRetentionModule {}
