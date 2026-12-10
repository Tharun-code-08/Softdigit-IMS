import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import {
  DEFAULT_DAILY_SUMMARY_CRON,
  DEFAULT_LOW_STOCK_CRON,
  DEFAULT_OVERDUE_PAYMENT_CRON,
  NOTIFICATION_QUEUE,
  type NotificationJob,
} from './notification-jobs';

const NOTIFICATION_TYPES: NotificationJob['type'][] = ['daily_summary', 'low_stock_alert', 'overdue_payment'];

// How often the app looks for companies that have no schedules yet (sweepMissingSchedules).
const DEFAULT_SWEEP_MS = 10 * 60_000;
const MIN_SWEEP_MS = 1_000;
// A timer cannot wait longer than this: Node turns a longer delay into 1 ms, and the check would then run nonstop.
const MAX_SWEEP_MS = 2_147_483_647;

/**
 * Registers BullMQ job schedulers (one per notification type per company). Schedulers are keyed by type+company, so a
 * restart or a changed cron updates the schedule in place.
 *
 * At application startup every company is scheduled and the schedules that are no longer wanted (feature off, legacy
 * repeatables, deleted companies) are removed. A company created while the app runs gets its schedules from a check
 * that runs every ten minutes afterwards (NOTIFICATION_SCHEDULE_SWEEP_MS, in milliseconds; 0 turns it off): before it,
 * such a company waited for the next start, and every deploy restarts the app. The check only adds schedules.
 *
 * The app starts, and this runs, outside any tenant. The company listing therefore asks for system access (#239):
 * without it, strict mode (the default) shows the database no company, so nothing was scheduled and every existing
 * schedule was removed at each start.
 */
@Injectable()
export class NotificationSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(NotificationSchedulerService.name);
  private sweepTimer?: NodeJS.Timeout;
  // The check that is running now, if any: a second call shares it, and a start waits for it.
  private sweeping?: Promise<number>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @InjectQueue(NOTIFICATION_QUEUE) private readonly queue: Queue<NotificationJob>,
  ) {}

  async onApplicationBootstrap() {
    // A second start (the tests do that) must not leave two timers. It must also not run beside a check that is still
    // going: that check could put back, from a list it read earlier, a schedule this start has just removed.
    this.stopSweepTimer();
    try {
      await this.sweeping;
      if (!this.notificationsEnabled()) {
        await this.removeSchedulers(() => true);
        return;
      }
      await this.scheduleAll();
    } catch (err) {
      // Scheduling failures must never block the app from starting.
      this.logger.error(`Failed to schedule notifications: ${(err as Error).message}`);
    }
    // Also after a start that failed: the check then registers, ten minutes later, what this start could not.
    this.startSweepTimer();
  }

  onModuleDestroy() {
    this.stopSweepTimer();
  }

  /**
   * Every company, across tenants. Runs at start and on a timer, outside any request, so it asks for system access: with
   * neither a tenant nor system access a query sees no row of a tenant table (strict mode, the default since #239).
   */
  private listCompanies() {
    return TenantContext.runWithSystemAccess(() => this.prisma.company.findMany({ select: { id: true } }));
  }

  private async scheduleAll() {
    const companies = await this.listCompanies();
    if (companies.length === 0) {
      // An empty list is not a reason to delete every schedule: a listing that cannot see the companies returns exactly
      // that, and it is how notifications stayed off unseen. Leave the schedules as they are and say so.
      this.logger.warn('No company found: notification schedules left as they are');
      return;
    }
    const wanted = new Set(
      companies.flatMap((c) => NOTIFICATION_TYPES.map((type) => this.schedulerId(type, c.id))),
    );
    // Drops legacy cron-keyed repeatables and schedules of deleted companies.
    await this.removeSchedulers((key) => !wanted.has(key));
    for (const company of companies) {
      await this.upsertSchedules(company.id, NOTIFICATION_TYPES);
    }
    this.logger.log(`Notification schedules registered for ${companies.length} company/companies`);
  }

  /**
   * Registers the schedules of every company that lacks some and returns how many companies that was. This is what
   * schedules a company created after the app started, within one interval.
   *
   * It only adds. Removing schedules (deleted companies, legacy keys) stays with the start: a company list that is wrong,
   * as it was for days in production when it came back empty, must not be able to delete schedules from a timer.
   * Two calls at the same time share one run.
   */
  sweepMissingSchedules(): Promise<number> {
    if (!this.notificationsEnabled()) return Promise.resolve(0);
    this.sweeping ??= this.registerMissingSchedules().finally(() => {
      this.sweeping = undefined;
    });
    return this.sweeping;
  }

  private async registerMissingSchedules(): Promise<number> {
    try {
      const companies = await this.listCompanies();
      if (companies.length === 0) return 0;
      const present = new Set((await this.queue.getJobSchedulers()).map((scheduler) => scheduler.key));
      let registered = 0;
      for (const company of companies) {
        const missing = NOTIFICATION_TYPES.filter((type) => !present.has(this.schedulerId(type, company.id)));
        if (missing.length === 0) continue;
        try {
          await this.upsertSchedules(company.id, missing);
          registered += 1;
        } catch (err) {
          // One company must not keep the others waiting; the next check tries it again.
          this.logger.warn(`Could not register the notification schedules of company ${company.id}: ${(err as Error).message}`);
        }
      }
      if (registered > 0) this.logger.log(`Notification schedules registered for ${registered} new company/companies`);
      return registered;
    } catch (err) {
      this.logger.warn(`Check for companies without notification schedules failed: ${(err as Error).message}`);
      return 0;
    }
  }

  private startSweepTimer() {
    const every = this.sweepIntervalMs();
    if (every === 0) return;
    this.sweepTimer = setInterval(() => void this.sweepMissingSchedules(), every);
    // Plain timer, unref'd, like the other background sweeps here: it must never hold the process open at shutdown.
    this.sweepTimer.unref();
  }

  private stopSweepTimer() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = undefined;
  }

  /** Milliseconds between two checks; 0 means no check. A setting that is not a number means the default. */
  private sweepIntervalMs(): number {
    const raw = this.config.get<string>('NOTIFICATION_SCHEDULE_SWEEP_MS');
    if (raw === undefined || raw.trim() === '') return DEFAULT_SWEEP_MS;
    const ms = Number(raw);
    if (!Number.isFinite(ms) || ms < 0) return DEFAULT_SWEEP_MS;
    if (ms === 0) return 0;
    return Math.min(Math.max(Math.floor(ms), MIN_SWEEP_MS), MAX_SWEEP_MS);
  }

  private schedulerId(type: NotificationJob['type'], companyId: string): string {
    return `${type}-${companyId}`;
  }

  private async removeSchedulers(shouldRemove: (key: string) => boolean) {
    const schedulers = await this.queue.getJobSchedulers();
    for (const scheduler of schedulers) {
      if (shouldRemove(scheduler.key)) await this.queue.removeJobScheduler(scheduler.key);
    }
  }

  private async upsertSchedules(companyId: string, types: NotificationJob['type'][]) {
    for (const type of types) await this.upsertRepeatable(type, companyId, this.cronFor(type));
  }

  private async upsertRepeatable(
    type: NotificationJob['type'],
    companyId: string,
    cron: string,
  ) {
    await this.queue.upsertJobScheduler(
      this.schedulerId(type, companyId),
      // Crons are business hours (08:00 daily…), not server time.
      { pattern: cron, tz: this.timezone() },
      {
        name: type,
        data: { type, companyId },
        opts: { removeOnComplete: 50, removeOnFail: 20 },
      },
    );
  }

  private timezone(): string {
    return this.config.get<string>('NOTIFICATION_TIMEZONE') ?? 'Asia/Kolkata';
  }

  notificationsEnabled(): boolean {
    return this.config.get<string>('AGENT_NOTIFICATIONS_ENABLED') === 'true';
  }

  private cronFor(type: NotificationJob['type']): string {
    switch (type) {
      case 'daily_summary':
        return this.dailyCron();
      case 'low_stock_alert':
        return this.lowStockCron();
      case 'overdue_payment':
        return this.overduePaymentCron();
    }
  }

  private dailyCron(): string {
    return this.config.get<string>('NOTIFICATION_DAILY_SUMMARY_CRON') ?? DEFAULT_DAILY_SUMMARY_CRON;
  }

  private lowStockCron(): string {
    return this.config.get<string>('NOTIFICATION_LOW_STOCK_CRON') ?? DEFAULT_LOW_STOCK_CRON;
  }

  private overduePaymentCron(): string {
    return this.config.get<string>('NOTIFICATION_OVERDUE_PAYMENT_CRON') ?? DEFAULT_OVERDUE_PAYMENT_CRON;
  }
}
