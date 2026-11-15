import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountingBooksStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { DeferredService } from './deferred.service';

export const DEFERRED_RECOGNITION_QUEUE = 'deferred-recognition';
export const DEFERRED_RECOGNITION_JOB_ID = 'deferred-recognition-nightly';
/** 03:30 every night (server time), after the ledger health check and bank matching. */
export const DEFERRED_RECOGNITION_CRON_DEFAULT = '30 3 * * *';

/**
 * Registers the nightly recognition of deferred revenue and expense (accounting roadmap slice 6.4). On unless
 * DEFERRED_RECOGNITION_ENABLED is 'false' or '0'. Each month of a schedule is recognized once its last day has come.
 */
@Injectable()
export class DeferredRecognitionScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(DeferredRecognitionScheduler.name);

  constructor(
    @InjectQueue(DEFERRED_RECOGNITION_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('DEFERRED_RECOGNITION_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Nightly deferred recognition disabled via DEFERRED_RECOGNITION_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('DEFERRED_RECOGNITION_CRON', DEFERRED_RECOGNITION_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [DEFERRED_RECOGNITION_JOB_ID]);
      await this.queue.upsertJobScheduler(
        DEFERRED_RECOGNITION_JOB_ID,
        { pattern: cron },
        { name: DEFERRED_RECOGNITION_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Nightly deferred recognition scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the nightly deferred recognition: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For every company whose books are active, each as that company (RLS bounds it): recognizes the months now due. */
@Processor(DEFERRED_RECOGNITION_QUEUE)
export class DeferredRecognitionProcessor extends WorkerHost {
  private readonly logger = new Logger(DeferredRecognitionProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly deferred: DeferredService,
  ) {
    super();
  }

  process(_job: Job) {
    return TenantContext.runWithSystemAccess(() => this.runAll());
  }

  private async runAll() {
    const companies = await this.prisma.accountingSettings.findMany({ where: { status: AccountingBooksStatus.ACTIVE }, select: { companyId: true } });
    let posted = 0;
    for (const { companyId } of companies) {
      try {
        const run = await runJobAsCompany(
          'deferred-recognition',
          () => companyId,
          async () => {
            const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
            const today = businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
            return this.deferred.processDue(companyId, today, null);
          },
          this.logger,
        );
        posted += run.posted;
      } catch (err) {
        this.logger.error(`Nightly deferred recognition failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, posted };
  }
}
