import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { TenantContext } from '../../common/tenant/tenant-context';
import { MaterialRequestReorderService } from './material-request-reorder.service';

export const MATERIAL_REQUEST_REORDER_QUEUE = 'material-request-reorder';
export const MATERIAL_REQUEST_REORDER_JOB_ID = 'material-request-reorder-nightly';
/** 04:15 every night (server time), after the accounting jobs. */
export const MATERIAL_REQUEST_REORDER_CRON_DEFAULT = '15 4 * * *';

/** Registers the nightly reorder check (B3.3b). On unless MATERIAL_REQUEST_REORDER_ENABLED is 'false' or '0'. */
@Injectable()
export class MaterialRequestReorderScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(MaterialRequestReorderScheduler.name);

  constructor(
    @InjectQueue(MATERIAL_REQUEST_REORDER_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('MATERIAL_REQUEST_REORDER_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Nightly reorder requests disabled via MATERIAL_REQUEST_REORDER_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('MATERIAL_REQUEST_REORDER_CRON', MATERIAL_REQUEST_REORDER_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [MATERIAL_REQUEST_REORDER_JOB_ID]);
      await this.queue.upsertJobScheduler(
        MATERIAL_REQUEST_REORDER_JOB_ID,
        { pattern: cron },
        { name: MATERIAL_REQUEST_REORDER_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Nightly reorder requests scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the nightly reorder requests: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For each company with reorder quantities, as that company (RLS bounds it): raises the requests now due. */
@Processor(MATERIAL_REQUEST_REORDER_QUEUE)
export class MaterialRequestReorderProcessor extends WorkerHost {
  private readonly logger = new Logger(MaterialRequestReorderProcessor.name);

  constructor(private readonly reorder: MaterialRequestReorderService) {
    super();
  }

  process(_job: Job) {
    return this.runAll();
  }

  async runAll() {
    const companies = await TenantContext.runWithSystemAccess(() => this.reorder.companiesWithReorderLevels());
    let requests = 0;
    for (const companyId of companies) {
      try {
        const run = await runJobAsCompany('material-request-reorder', () => companyId, () => this.reorder.raise(companyId), this.logger);
        requests += run.requests.length;
      } catch (err) {
        this.logger.error(`Nightly reorder requests failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, requests };
  }
}
