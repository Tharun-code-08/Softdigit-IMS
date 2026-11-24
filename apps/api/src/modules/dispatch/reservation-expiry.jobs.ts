import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { TenantContext } from '../../common/tenant/tenant-context';
import { ReservationExpiryService } from './reservation-expiry.service';

export const RESERVATION_EXPIRY_QUEUE = 'stock-reservation-expiry';
export const RESERVATION_EXPIRY_JOB_ID = 'stock-reservation-expiry-nightly';
/** 04:30 every night (server time). */
export const RESERVATION_EXPIRY_CRON_DEFAULT = '30 4 * * *';

/** Registers the nightly reservation expiry (B3.5d). On unless STOCK_RESERVATION_EXPIRY_ENABLED is 'false' or '0'. */
@Injectable()
export class ReservationExpiryScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReservationExpiryScheduler.name);

  constructor(
    @InjectQueue(RESERVATION_EXPIRY_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('STOCK_RESERVATION_EXPIRY_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Nightly reservation expiry disabled via STOCK_RESERVATION_EXPIRY_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('STOCK_RESERVATION_EXPIRY_CRON', RESERVATION_EXPIRY_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [RESERVATION_EXPIRY_JOB_ID]);
      await this.queue.upsertJobScheduler(
        RESERVATION_EXPIRY_JOB_ID,
        { pattern: cron },
        { name: RESERVATION_EXPIRY_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Nightly reservation expiry scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the nightly reservation expiry: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For each company with an expiry set, as that company (RLS bounds it): releases the reservations now too old. */
@Processor(RESERVATION_EXPIRY_QUEUE)
export class ReservationExpiryProcessor extends WorkerHost {
  private readonly logger = new Logger(ReservationExpiryProcessor.name);

  constructor(private readonly expiry: ReservationExpiryService) {
    super();
  }

  process(_job: Job) {
    return this.runAll();
  }

  async runAll(now = new Date()) {
    const companies = await TenantContext.runWithSystemAccess(() => this.expiry.companiesWithExpiry());
    let orders = 0;
    for (const { companyId, days } of companies) {
      try {
        orders += (await runJobAsCompany('stock-reservation-expiry', () => companyId, () => this.expiry.expire(companyId, days, now), this.logger)).orders;
      } catch (err) {
        this.logger.error(`Reservation expiry failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, orders };
  }
}
