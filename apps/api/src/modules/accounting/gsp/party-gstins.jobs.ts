import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PARTY_GSTIN_CHECK_LIMIT, PARTY_GSTIN_QUEUE, PartyGstinsService } from './party-gstins.service';

export { PARTY_GSTIN_QUEUE };
export const PARTY_GSTIN_JOB_ID = 'party-gstin-check-nightly';
/** 03:15 every night (server time). */
export const PARTY_GSTIN_CRON_DEFAULT = '15 3 * * *';

/** Registers the nightly party GSTIN check (B5.3). On unless PARTY_GSTIN_CHECK_ENABLED is 'false' or '0'. */
@Injectable()
export class PartyGstinScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PartyGstinScheduler.name);

  constructor(
    @InjectQueue(PARTY_GSTIN_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('PARTY_GSTIN_CHECK_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Nightly party GSTIN check disabled via PARTY_GSTIN_CHECK_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('PARTY_GSTIN_CHECK_CRON', PARTY_GSTIN_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [PARTY_GSTIN_JOB_ID]);
      await this.queue.upsertJobScheduler(PARTY_GSTIN_JOB_ID, { pattern: cron }, { name: PARTY_GSTIN_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } });
      this.logger.log(`Nightly party GSTIN check scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the nightly party GSTIN check: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/**
 * For each company with active books, the accounting module on and a GSTIN whose portal credentials are verified, as
 * that company (RLS bounds it): checks the party GSTINs due (never checked, or a week ago or more), at most
 * PARTY_GSTIN_CHECK_LIMIT a night. A company whose check is already running (on demand) is skipped tonight.
 */
@Processor(PARTY_GSTIN_QUEUE)
export class PartyGstinProcessor extends WorkerHost {
  private readonly logger = new Logger(PartyGstinProcessor.name);

  constructor(
    private readonly parties: PartyGstinsService,
    private readonly modules: ModuleAccessService,
  ) {
    super();
  }

  process(_job: Job) {
    return this.runAll();
  }

  async runAll() {
    const companies = await TenantContext.runWithSystemAccess(() => this.parties.companiesThatCanCheck());
    const total = { companies: 0, checked: 0, refused: 0, failed: 0, stopped: [] as { companyId: string; reason: string }[] };
    for (const companyId of companies) {
      try {
        if (!(await this.modules.isEnabled(companyId, null, 'compliance'))) continue;
        total.companies += 1;
        const r = await runJobAsCompany('party-gstin-check', () => companyId, () => this.parties.checkDue(companyId, { limit: PARTY_GSTIN_CHECK_LIMIT }), this.logger);
        total.checked += r.checked;
        total.refused += r.refused;
        total.failed += r.failed;
        if (r.stopped) total.stopped.push({ companyId, reason: r.stopped });
      } catch (err) {
        this.logger.error(`Party GSTIN check failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return total;
  }
}
