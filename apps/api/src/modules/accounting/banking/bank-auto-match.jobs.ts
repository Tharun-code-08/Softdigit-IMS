import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountingBooksStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { BankReconciliationService } from './bank-reconciliation.service';

export const BANK_AUTO_MATCH_QUEUE = 'bank-auto-match';
export const BANK_AUTO_MATCH_JOB_ID = 'bank-auto-match-nightly';
/** 03:00 every night (server time), after the ledger health check. */
export const BANK_AUTO_MATCH_CRON_DEFAULT = '0 3 * * *';

/**
 * Registers the nightly automatic bank matching (accounting roadmap slice 5.2b). On unless BANK_AUTO_MATCH_ENABLED is
 * 'false' or '0'. It matches statement lines to postings recorded since the statement was imported, and only what
 * matches beyond doubt; it records no journals (bank rules run when someone imports or presses Match automatically).
 */
@Injectable()
export class BankAutoMatchScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(BankAutoMatchScheduler.name);

  constructor(
    @InjectQueue(BANK_AUTO_MATCH_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('BANK_AUTO_MATCH_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Nightly bank matching disabled via BANK_AUTO_MATCH_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('BANK_AUTO_MATCH_CRON', BANK_AUTO_MATCH_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [BANK_AUTO_MATCH_JOB_ID]);
      await this.queue.upsertJobScheduler(
        BANK_AUTO_MATCH_JOB_ID,
        { pattern: cron },
        { name: BANK_AUTO_MATCH_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Nightly bank matching scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the nightly bank matching: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For every company whose books are active, each as that company (RLS bounds it): matches its bank accounts' lines. */
@Processor(BANK_AUTO_MATCH_QUEUE)
export class BankAutoMatchProcessor extends WorkerHost {
  private readonly logger = new Logger(BankAutoMatchProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliation: BankReconciliationService,
  ) {
    super();
  }

  process(_job: Job) {
    return TenantContext.runWithSystemAccess(() => this.runAll());
  }

  private async runAll() {
    const companies = await this.prisma.accountingSettings.findMany({ where: { status: AccountingBooksStatus.ACTIVE }, select: { companyId: true } });
    let matched = 0;
    for (const { companyId } of companies) {
      try {
        const run = await runJobAsCompany('bank-auto-match', () => companyId, () => this.reconciliation.autoMatchAll(companyId), this.logger);
        matched += run.matched;
      } catch (err) {
        this.logger.error(`Nightly bank matching failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, matched };
  }
}
