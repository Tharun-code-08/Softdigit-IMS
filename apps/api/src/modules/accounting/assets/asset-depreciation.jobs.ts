import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountingBooksStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { AssetsService } from './assets.service';

export const ASSET_DEPRECIATION_QUEUE = 'asset-depreciation';
export const ASSET_DEPRECIATION_JOB_ID = 'asset-depreciation-nightly';
/** 04:00 every night (server time), after recurring journals. */
export const ASSET_DEPRECIATION_CRON_DEFAULT = '0 4 * * *';

/**
 * Registers the nightly posting of asset depreciation (accounting roadmap slice 7.1a). On unless
 * ASSET_DEPRECIATION_ENABLED is 'false' or '0'. Each month of an asset's schedule posts once its last day has come.
 */
@Injectable()
export class AssetDepreciationScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(AssetDepreciationScheduler.name);

  constructor(
    @InjectQueue(ASSET_DEPRECIATION_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('ASSET_DEPRECIATION_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Nightly asset depreciation disabled via ASSET_DEPRECIATION_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('ASSET_DEPRECIATION_CRON', ASSET_DEPRECIATION_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [ASSET_DEPRECIATION_JOB_ID]);
      await this.queue.upsertJobScheduler(
        ASSET_DEPRECIATION_JOB_ID,
        { pattern: cron },
        { name: ASSET_DEPRECIATION_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Nightly asset depreciation scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the nightly asset depreciation: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For every company whose books are active, each as that company (RLS bounds it): posts the months that have ended. */
@Processor(ASSET_DEPRECIATION_QUEUE)
export class AssetDepreciationProcessor extends WorkerHost {
  private readonly logger = new Logger(AssetDepreciationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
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
        const run = await runJobAsCompany('asset-depreciation', () => companyId, async () => this.assets.processDue(companyId, await this.assets.today(companyId), null), this.logger);
        posted += run.posted;
      } catch (err) {
        this.logger.error(`Nightly asset depreciation failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, posted };
  }
}
