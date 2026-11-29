import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountingBooksStatus, AccountingPeriodStatus, AlertType, NotificationModule, NotificationPriority } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { resolveRolePermissions } from '../../../common/auth/role-permissions';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { PushService } from '../../notifications/push/push.service';
import { memberOf, roleInCompany } from '../../../common/auth/company-members';

export const PERIOD_LOCK_REMINDER_QUEUE = 'period-lock-reminder';
export const PERIOD_LOCK_REMINDER_JOB_ID = 'period-lock-reminder-monthly';
/** 09:00 on the 5th of every month (server time): time to finish last month's entries, then lock. */
export const PERIOD_LOCK_REMINDER_CRON_DEFAULT = '0 9 5 * *';
export const PERIOD_LOCK_REMINDER_REF = 'PERIOD_LOCK_REMINDER';

type Period = { id: string; name: string; endDate: Date; status: AccountingPeriodStatus };

/** First day of the month `today` falls in (UTC date). */
function monthStart(today: Date): Date {
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
}

/** Open periods that ended before this month began: the ones a month-end close should have locked. */
export function periodsToLock<T extends Period>(periods: T[], today: Date): T[] {
  const start = monthStart(today).getTime();
  return periods.filter((p) => p.status === AccountingPeriodStatus.OPEN && p.endDate.getTime() < start).sort((a, b) => a.endDate.getTime() - b.endDate.getTime());
}

/** The reminder's wording for the open periods (oldest first). */
export function reminderText(periods: Period[]): { title: string; message: string } {
  const names = periods.map((p) => p.name);
  const list = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
  return {
    title: periods.length === 1 ? `Lock ${names[0]}` : `Lock ${periods.length} past accounting periods`,
    message: `${list} ${periods.length === 1 ? 'is' : 'are'} still open. Once the month's entries are in, lock it so nothing more can be posted there: Accounting → Fiscal years → Lock through ${names[names.length - 1]}.`,
  };
}

/** Registers the monthly reminder. On unless PERIOD_LOCK_REMINDER_ENABLED is 'false' or '0'. */
@Injectable()
export class PeriodLockReminderScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PeriodLockReminderScheduler.name);

  constructor(
    @InjectQueue(PERIOD_LOCK_REMINDER_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('PERIOD_LOCK_REMINDER_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Period lock reminder disabled via PERIOD_LOCK_REMINDER_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('PERIOD_LOCK_REMINDER_CRON', PERIOD_LOCK_REMINDER_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [PERIOD_LOCK_REMINDER_JOB_ID]);
      await this.queue.upsertJobScheduler(
        PERIOD_LOCK_REMINDER_JOB_ID,
        { pattern: cron },
        { name: PERIOD_LOCK_REMINDER_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Period lock reminder scheduled with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the period lock reminder: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/**
 * For every company whose books are active, as that company: when periods that
 * ended before this month are still open, notify the people who can close the books
 * (accounting:close). One notification per person for the same latest open period.
 */
@Processor(PERIOD_LOCK_REMINDER_QUEUE)
export class PeriodLockReminderProcessor extends WorkerHost {
  private readonly logger = new Logger(PeriodLockReminderProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    /** Mobile A12: absent in hand-built unit tests. */
    @Optional() private readonly push?: PushService,
  ) {
    super();
  }

  process(_job: Job) {
    return this.run();
  }

  async run(today = new Date()) {
    const companies = await TenantContext.runWithSystemAccess(() =>
      this.prisma.accountingSettings.findMany({ where: { status: AccountingBooksStatus.ACTIVE }, select: { companyId: true } }),
    );
    let notified = 0;
    for (const { companyId } of companies) {
      try {
        notified += await runJobAsCompany('period-lock-reminder', () => companyId, () => this.remind(companyId, today), this.logger);
      } catch (err) {
        this.logger.error(`Period lock reminder failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, notified };
  }

  /** Notifies this company's closers; returns how many notifications were created. */
  async remind(companyId: string, today: Date): Promise<number> {
    const periods = await this.prisma.accountingPeriod.findMany({
      where: { companyId, status: AccountingPeriodStatus.OPEN, endDate: { lt: monthStart(today) } },
      select: { id: true, name: true, endDate: true, status: true },
    });
    const open = periodsToLock(periods, today);
    if (!open.length) return 0;
    const latest = open[open.length - 1];
    const users = await this.prisma.user.findMany({
      where: { isActive: true, deletedAt: null, ...memberOf(companyId) },
      select: { id: true, role: true, memberships: { where: { companyId }, select: { role: true }, take: 1 } },
    });
    const canClose = new Map<string, boolean>();
    const recipients: string[] = [];
    for (const user of users) {
      // The role they hold in THIS company (their membership), not their last-used one.
      const role = roleInCompany(user);
      if (!canClose.has(role.name)) {
        canClose.set(role.name, holdsPermission(await resolveRolePermissions(this.prisma as never, companyId, role), 'accounting:close'));
      }
      if (canClose.get(role.name)) recipients.push(user.id);
    }
    if (!recipients.length) return 0;
    const already = await this.prisma.notification.findMany({
      where: { companyId, referenceType: PERIOD_LOCK_REMINDER_REF, referenceId: latest.id, userId: { in: recipients } },
      select: { userId: true },
    });
    const done = new Set(already.map((n) => n.userId));
    const { title, message } = reminderText(open);
    const fresh = recipients.filter((id) => !done.has(id));
    if (!fresh.length) return 0;
    const created = await this.prisma.notification.createManyAndReturn({
      select: { id: true },
      data: fresh.map((userId) => ({
        userId,
        companyId,
        title,
        message,
        type: AlertType.PERIOD_LOCK_REMINDER,
        priority: NotificationPriority.NORMAL,
        module: NotificationModule.SYSTEM,
        referenceType: PERIOD_LOCK_REMINDER_REF,
        referenceId: latest.id,
        deepLink: '/accounting/fiscal-years',
        actionUrl: '/accounting/fiscal-years',
        expiresAt: new Date(today.getTime() + 30 * 24 * 3600_000),
      })),
    });
    await this.push?.queueFor(created.map((n) => n.id));
    return fresh.length;
  }
}
