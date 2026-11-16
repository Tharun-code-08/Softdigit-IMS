import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CustomerSubscriptionStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { CustomerSubscriptionsService } from './customer-subscriptions.service';

export const CUSTOMER_SUBSCRIPTIONS_QUEUE = 'customer-subscriptions';
export const CUSTOMER_SUBSCRIPTIONS_JOB_ID = 'customer-subscriptions-nightly';
/** 04:15 every night (server time), after asset depreciation. */
export const CUSTOMER_SUBSCRIPTIONS_CRON_DEFAULT = '15 4 * * *';

/**
 * Registers the nightly billing of customer subscriptions (accounting roadmap slice 7.2). On unless
 * CUSTOMER_SUBSCRIPTIONS_ENABLED is 'false' or '0'.
 */
@Injectable()
export class CustomerSubscriptionsScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(CustomerSubscriptionsScheduler.name);

  constructor(
    @InjectQueue(CUSTOMER_SUBSCRIPTIONS_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('CUSTOMER_SUBSCRIPTIONS_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Nightly customer subscription billing disabled via CUSTOMER_SUBSCRIPTIONS_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('CUSTOMER_SUBSCRIPTIONS_CRON', CUSTOMER_SUBSCRIPTIONS_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [CUSTOMER_SUBSCRIPTIONS_JOB_ID]);
      await this.queue.upsertJobScheduler(
        CUSTOMER_SUBSCRIPTIONS_JOB_ID,
        { pattern: cron },
        { name: CUSTOMER_SUBSCRIPTIONS_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Nightly customer subscription billing scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the nightly customer subscription billing: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For every company with a subscription to bill, each as that company (RLS bounds it): invoices the periods now due. */
@Processor(CUSTOMER_SUBSCRIPTIONS_QUEUE)
export class CustomerSubscriptionsProcessor extends WorkerHost {
  private readonly logger = new Logger(CustomerSubscriptionsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: CustomerSubscriptionsService,
  ) {
    super();
  }

  process(_job: Job) {
    return TenantContext.runWithSystemAccess(() => this.runAll());
  }

  private async runAll() {
    const companies = await this.prisma.customerSubscription.findMany({
      where: { status: CustomerSubscriptionStatus.ACTIVE, nextPeriodStart: { not: null } },
      select: { companyId: true },
      distinct: ['companyId'],
    });
    let invoiced = 0;
    for (const { companyId } of companies) {
      try {
        const run = await runJobAsCompany('customer-subscriptions', () => companyId, () => this.subscriptions.runDue(companyId, null), this.logger);
        invoiced += run.invoiced;
        if (run.failed.length) this.logger.warn(`Customer subscriptions for company ${companyId}: ${run.failed.length} period(s) could not be invoiced`);
      } catch (err) {
        this.logger.error(`Nightly customer subscription billing failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, invoiced };
  }
}
