import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountingBooksStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { FiscalYearService } from '../periods/fiscal-year.service';
import { GlBalancesService } from '../reports/gl-balances.service';
import { LedgerHealthService } from './ledger-health.service';

export const LEDGER_HEALTH_QUEUE = 'ledger-health';
export const LEDGER_HEALTH_JOB_ID = 'ledger-health-nightly';
/** 02:30 every night (server time). */
export const LEDGER_HEALTH_CRON_DEFAULT = '30 2 * * *';

/**
 * Registers the nightly ledger health check. On unless LEDGER_HEALTH_ENABLED is
 * 'false' or '0': it only reads the books of companies whose books are active.
 */
@Injectable()
export class LedgerHealthScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(LedgerHealthScheduler.name);

  constructor(
    @InjectQueue(LEDGER_HEALTH_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('LEDGER_HEALTH_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Ledger health check disabled via LEDGER_HEALTH_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('LEDGER_HEALTH_CRON', LEDGER_HEALTH_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [LEDGER_HEALTH_JOB_ID]);
      await this.queue.upsertJobScheduler(
        LEDGER_HEALTH_JOB_ID,
        { pattern: cron },
        { name: LEDGER_HEALTH_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Ledger health check scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the ledger health check: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/**
 * For every company whose books are active, each as that company (RLS bounds
 * it): creates the next fiscal year when the current one ends within 60 days,
 * refreshes the balance snapshots, then runs the health check.
 */
@Processor(LEDGER_HEALTH_QUEUE)
export class LedgerHealthProcessor extends WorkerHost {
  private readonly logger = new Logger(LedgerHealthProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly health: LedgerHealthService,
    private readonly balances: GlBalancesService,
    private readonly fiscalYears: FiscalYearService,
  ) {
    super();
  }

  process(_job: Job) {
    return TenantContext.runWithSystemAccess(() => this.runAll());
  }

  private async runAll() {
    const companies = await this.prisma.accountingSettings.findMany({ where: { status: AccountingBooksStatus.ACTIVE }, select: { companyId: true } });
    let issues = 0;
    for (const { companyId } of companies) {
      await runJobAsCompany('fiscal-year-rollover', () => companyId, () => this.fiscalYears.ensureNext(companyId), this.logger).catch((err: unknown) =>
        this.logger.error(`Next fiscal year check failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`),
      );
      // Fold the day's ledger lines into the balance snapshots the statements read; they stay exact without it, only slower.
      await runJobAsCompany('gl-snapshots', () => companyId, () => this.balances.refresh(companyId), this.logger).catch((err: unknown) =>
        this.logger.error(`Balance snapshot refresh failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`),
      );
      try {
        const run = await runJobAsCompany('ledger-health', () => companyId, () => this.health.run(companyId, 'SCHEDULED'), this.logger);
        if (run.status !== 'OK') issues++;
      } catch (err) {
        this.logger.error(`Ledger health check failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, withIssues: issues };
  }
}
