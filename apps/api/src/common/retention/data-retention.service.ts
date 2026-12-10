import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { DocumentEmailStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '../tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { cutoff, retentionConfig, type RetentionConfig } from './data-retention';

/** How often a server runs retention at most; the scheduled health check calls it every few minutes. */
const RUN_EVERY_MS = 6 * 3_600_000;

/** What an email that is no longer being sent can be in: only these rows are ever cleared or deleted. */
const FINISHED_EMAIL: DocumentEmailStatus[] = [
  DocumentEmailStatus.SENT,
  DocumentEmailStatus.DELIVERED,
  DocumentEmailStatus.FAILED,
  DocumentEmailStatus.BOUNCED,
  DocumentEmailStatus.COMPLAINED,
];

export type EmailRetentionResult = { bodiesCleared: number; rowsDeleted: number; systemDeleted: number };

/** Deletes expired job failures, expired email logs and, when configured, expired tenant audit logs. Counts are logged; no row content. */
@Injectable()
export class DataRetentionService {
  private readonly logger = new Logger(DataRetentionService.name);
  private lastRun = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Runs when due (`force` skips the 6-hour spacing). Never throws. */
  async runIfDue(now = new Date(), force = false): Promise<{ jobFailures: number; auditLogs: number | null; email: EmailRetentionResult | null } | null> {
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
      return { jobFailures: jobs.count, auditLogs: audits, email: await this.runEmailRetention(now, cfg) };
    } catch (error) {
      this.logger.warn(`Retention did not run: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * The email logs: the text of a business email goes first, then its row; the platform's own mail goes
   * as one. Mail still being sent is never touched. A failure here is logged and does not stop the rest.
   */
  private async runEmailRetention(now: Date, cfg: RetentionConfig): Promise<EmailRetentionResult | null> {
    try {
      return await TenantContext.runWithSystemAccess(async () => {
        const cleared = await this.prisma.documentEmailOutbox.updateMany({
          where: {
            status: { in: FINISHED_EMAIL },
            createdAt: { lt: cutoff(now, cfg.emailBodyDays) },
            OR: [{ bodyHtml: { not: null } }, { bodyText: { not: null } }],
          },
          data: { bodyHtml: null, bodyText: null, payloadJson: {} },
        });
        const rows = await this.prisma.documentEmailOutbox.deleteMany({
          where: { status: { in: FINISHED_EMAIL }, createdAt: { lt: cutoff(now, cfg.emailLogDays) } },
        });
        const system = await this.prisma.systemEmailMessage.deleteMany({ where: { createdAt: { lt: cutoff(now, cfg.systemEmailDays) } } });
        if (cleared.count || rows.count || system.count) {
          this.logger.log(`Retention: cleared ${cleared.count} email bodies, deleted ${rows.count} email log rows and ${system.count} system emails`);
        }
        return { bodiesCleared: cleared.count, rowsDeleted: rows.count, systemDeleted: system.count };
      });
    } catch (error) {
      this.logger.warn(`Email retention did not run: ${(error as Error).message}`);
      return null;
    }
  }
}

@Global()
@Module({ providers: [DataRetentionService], exports: [DataRetentionService] })
export class DataRetentionModule {}
