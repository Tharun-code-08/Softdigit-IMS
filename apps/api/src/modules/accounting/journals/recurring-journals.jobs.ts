import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountingBooksStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { RecurringJournalsService } from './recurring-journals.service';

export const RECURRING_JOURNALS_QUEUE = 'recurring-journals';
export const RECURRING_JOURNALS_JOB_ID = 'recurring-journals-nightly';
/** 03:45 every night (server time), after deferred recognition. */
export const RECURRING_JOURNALS_CRON_DEFAULT = '45 3 * * *';

/**
 * Registers the nightly run of recurring journals (accounting roadmap slice 6.6). On unless RECURRING_JOURNALS_ENABLED
 * is 'false' or '0'.
 */
@Injectable()
export class RecurringJournalsScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(RecurringJournalsScheduler.name);

  constructor(
    @InjectQueue(RECURRING_JOURNALS_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('RECURRING_JOURNALS_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Nightly recurring journals disabled via RECURRING_JOURNALS_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('RECURRING_JOURNALS_CRON', RECURRING_JOURNALS_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [RECURRING_JOURNALS_JOB_ID]);
      await this.queue.upsertJobScheduler(
        RECURRING_JOURNALS_JOB_ID,
        { pattern: cron },
        { name: RECURRING_JOURNALS_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Nightly recurring journals scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the nightly recurring journals: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For every company whose books are active, each as that company (RLS bounds it): makes the dates now due. */
@Processor(RECURRING_JOURNALS_QUEUE)
export class RecurringJournalsProcessor extends WorkerHost {
  private readonly logger = new Logger(RecurringJournalsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly recurring: RecurringJournalsService,
  ) {
    super();
  }

  process(_job: Job) {
    return TenantContext.runWithSystemAccess(() => this.runAll());
  }

  private async runAll() {
    const companies = await this.prisma.accountingSettings.findMany({ where: { status: AccountingBooksStatus.ACTIVE }, select: { companyId: true } });
    let made = 0;
    for (const { companyId } of companies) {
      try {
        const run = await runJobAsCompany('recurring-journals', () => companyId, async () => this.recurring.runDue(companyId, await this.recurring.today(companyId), null), this.logger);
        made += run.made;
        if (run.failed.length) this.logger.warn(`Recurring journals for company ${companyId}: ${run.failed.length} date(s) could not be made`);
      } catch (err) {
        this.logger.error(`Nightly recurring journals failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, made };
  }
}
