import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { TenantContext } from '../../common/tenant/tenant-context';
import { StockRepostService } from './stock-repost.service';

export const STOCK_REPOST_QUEUE = 'stock-repost';
export const STOCK_REPOST_JOB_ID = 'stock-repost-every-15-minutes';
/** Every 15 minutes. */
export const STOCK_REPOST_CRON_DEFAULT = '*/15 * * * *';

/** Registers the stock repost run (B3.6). On unless STOCK_REPOST_ENABLED is 'false' or '0'. */
@Injectable()
export class StockRepostScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(StockRepostScheduler.name);

  constructor(
    @InjectQueue(STOCK_REPOST_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('STOCK_REPOST_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Stock repost run disabled via STOCK_REPOST_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('STOCK_REPOST_CRON', STOCK_REPOST_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [STOCK_REPOST_JOB_ID]);
      await this.queue.upsertJobScheduler(
        STOCK_REPOST_JOB_ID,
        { pattern: cron },
        { name: STOCK_REPOST_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Stock repost run scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the stock repost run: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For each company with requests waiting, as that company (RLS bounds it): replays and revalues them. */
@Processor(STOCK_REPOST_QUEUE)
export class StockRepostProcessor extends WorkerHost {
  private readonly logger = new Logger(StockRepostProcessor.name);

  constructor(private readonly reposts: StockRepostService) {
    super();
  }

  process(_job: Job) {
    return this.runAll();
  }

  async runAll() {
    const companies = await TenantContext.runWithSystemAccess(() => this.reposts.companiesWithPending());
    const total = { companies: companies.length, done: 0, failed: 0, revalued: 0 };
    for (const companyId of companies) {
      try {
        const r = await runJobAsCompany('stock-repost', () => companyId, () => this.reposts.runPending(companyId), this.logger);
        total.done += r.done;
        total.failed += r.failed;
        total.revalued += r.revalued;
      } catch (err) {
        this.logger.error(`Stock repost failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return total;
  }
}
