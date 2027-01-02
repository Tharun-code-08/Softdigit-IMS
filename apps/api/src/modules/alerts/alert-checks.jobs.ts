import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../notifications/services/notification.service';
import { AlertChecksService } from './alert-checks.service';

export const ALERT_CHECKS_QUEUE = 'alert-checks';
export const ALERT_CHECKS_JOB_ID = 'alert-checks-daily';
/** 07:30 every morning in India, before the shops open. */
export const ALERT_CHECKS_CRON = '30 7 * * *';
export const ALERT_CHECKS_TIME_ZONE = 'Asia/Kolkata';

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Registers the daily checks. Off unless ALERT_CHECKS_ENABLED is 'true': they email staff. */
@Injectable()
export class AlertChecksScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(AlertChecksScheduler.name);

  constructor(
    @InjectQueue(ALERT_CHECKS_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const isOn = String(this.config.get('ALERT_CHECKS_ENABLED') ?? '').trim().toLowerCase() === 'true';
    try {
      await removeStaleJobSchedulers(this.queue, isOn ? [ALERT_CHECKS_JOB_ID] : []);
      if (!isOn) return this.logger.log('Daily alert checks are off (ALERT_CHECKS_ENABLED)');
      await this.queue.upsertJobScheduler(
        ALERT_CHECKS_JOB_ID,
        { pattern: ALERT_CHECKS_CRON, tz: ALERT_CHECKS_TIME_ZONE },
        { name: ALERT_CHECKS_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Daily alert checks scheduled with cron: ${ALERT_CHECKS_CRON} (${ALERT_CHECKS_TIME_ZONE})`);
    } catch (error) {
      this.logger.error(`Failed to register the daily alert checks: ${reasonOf(error)}`);
    }
  }
}

/** Checks each company as that company (RLS bounds it), and takes away what nobody is shown any more: old alerts and notices past their time. */
@Processor(ALERT_CHECKS_QUEUE)
export class AlertChecksProcessor extends WorkerHost {
  private readonly logger = new Logger(AlertChecksProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly checks: AlertChecksService,
    private readonly notices: NotificationService,
  ) {
    super();
  }

  process(_job: Job) {
    return this.runAll();
  }

  async runAll() {
    const shopsOf = await TenantContext.runWithSystemAccess(() => this.shopsByCompany());
    let generated = 0;
    for (const [companyId, shopIds] of shopsOf) {
      try {
        generated += await runJobAsCompany(
          'alert-checks',
          () => companyId,
          async () => {
            const run = await this.checks.checkCompany(companyId, shopIds);
            await this.checks.deleteOld(companyId);
            return run.generated;
          },
          this.logger,
        );
      } catch (error) {
        this.logger.error(`Daily alert checks failed for company ${companyId}: ${reasonOf(error)}`);
      }
    }
    return { companies: shopsOf.size, generated, noticesDeleted: await this.deleteOldNotices() };
  }

  private async shopsByCompany(): Promise<Map<string, string[]>> {
    const shops = await this.prisma.shop.findMany({ where: { company: { isActive: true, suspendedAt: null } }, select: { id: true, companyId: true }, orderBy: { id: 'asc' } });
    const shopsOf = new Map<string, string[]>();
    for (const { id, companyId } of shops) if (companyId) shopsOf.set(companyId, [...(shopsOf.get(companyId) ?? []), id]);
    return shopsOf;
  }

  /** Of every company, also of one whose plan has ended. Nobody is shown them any more. */
  private async deleteOldNotices(): Promise<number> {
    try {
      return (await TenantContext.runWithSystemAccess(() => this.notices.deleteExpiredNotifications())).deleted;
    } catch (error) {
      this.logger.error(`Notices past their time were not deleted: ${reasonOf(error)}`);
      return 0;
    }
  }
}
