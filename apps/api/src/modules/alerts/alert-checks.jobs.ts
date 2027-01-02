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
export const ALERT_CLEANUP_JOB_ID = 'alert-cleanup-daily';
/** Half past three at night in India, when the shops are closed. */
export const ALERT_CLEANUP_CRON = '30 3 * * *';

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Registers the daily clean-up of old alerts and notices, and the daily checks. The checks are off unless
 * ALERT_CHECKS_ENABLED is 'true': they email staff. The clean-up tells nobody anything and always runs.
 */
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
      await removeStaleJobSchedulers(this.queue, [ALERT_CLEANUP_JOB_ID, ...(isOn ? [ALERT_CHECKS_JOB_ID] : [])]);
      await this.schedule(ALERT_CLEANUP_JOB_ID, ALERT_CLEANUP_CRON);
      if (!isOn) return this.logger.log('Daily alert checks are off (ALERT_CHECKS_ENABLED)');
      await this.schedule(ALERT_CHECKS_JOB_ID, ALERT_CHECKS_CRON);
      this.logger.log(`Daily alert checks scheduled with cron: ${ALERT_CHECKS_CRON} (${ALERT_CHECKS_TIME_ZONE})`);
    } catch (error) {
      this.logger.error(`Failed to register the daily jobs of the alerts: ${reasonOf(error)}`);
    }
  }

  private async schedule(id: string, pattern: string): Promise<void> {
    await this.queue.upsertJobScheduler(id, { pattern, tz: ALERT_CHECKS_TIME_ZONE }, { name: id, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } });
  }
}

/**
 * Two jobs, each company as that company (RLS bounds it). One checks it. The other takes away what nobody is shown any more:
 * old alerts, and notices past their time.
 */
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

  /** Only the job of the checks emails anybody. */
  process(job: Job) {
    return job.name === ALERT_CHECKS_JOB_ID ? this.runAll() : this.cleanUp();
  }

  /** The checks of every company. */
  async runAll() {
    let generated = 0;
    const companies = await this.forEachCompany('Daily alert checks', async (companyId, shopIds) => {
      generated += (await this.checks.checkCompany(companyId, shopIds)).generated;
    });
    return { companies, generated };
  }

  async cleanUp() {
    let alertsDeleted = 0;
    const companies = await this.forEachCompany('The clean-up of old alerts', async (companyId) => {
      alertsDeleted += (await this.checks.deleteOld(companyId)).deleted;
    });
    return { companies, alertsDeleted, noticesDeleted: await this.deleteOldNotices() };
  }

  /** One company after the other. One that fails does not stop those after it. */
  private async forEachCompany(what: string, work: (companyId: string, shopIds: string[]) => Promise<void>): Promise<number> {
    const shopsOf = await TenantContext.runWithSystemAccess(() => this.shopsByCompany());
    for (const [companyId, shopIds] of shopsOf) {
      try {
        await runJobAsCompany(ALERT_CHECKS_QUEUE, () => companyId, () => work(companyId, shopIds), this.logger);
      } catch (error) {
        this.logger.error(`${what} failed for company ${companyId}: ${reasonOf(error)}`);
      }
    }
    return shopsOf.size;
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
