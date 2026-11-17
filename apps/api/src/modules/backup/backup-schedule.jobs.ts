import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { BACKUP_FREQUENCY_KEY } from './backup-schedule';
import { BackupService } from './backup.service';

export const BACKUP_SCHEDULE_QUEUE = 'backup-schedule';
export const BACKUP_SCHEDULE_JOB_ID = 'backup-schedule-sweep';
/** Every hour at :20 (server time); each company's backup starts once its interval has passed. */
export const BACKUP_SCHEDULE_CRON_DEFAULT = '20 * * * *';

/** Registers the hourly sweep. On unless BACKUP_SCHEDULE_ENABLED is 'false' or '0'. */
@Injectable()
export class BackupScheduleScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(BackupScheduleScheduler.name);

  constructor(
    @InjectQueue(BACKUP_SCHEDULE_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('BACKUP_SCHEDULE_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Scheduled backups disabled via BACKUP_SCHEDULE_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const cron = this.config.get<string>('BACKUP_SCHEDULE_CRON', BACKUP_SCHEDULE_CRON_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [BACKUP_SCHEDULE_JOB_ID]);
      await this.queue.upsertJobScheduler(
        BACKUP_SCHEDULE_JOB_ID,
        { pattern: cron },
        { name: BACKUP_SCHEDULE_JOB_ID, data: {}, opts: { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } } },
      );
      this.logger.log(`Scheduled backups sweep registered with cron: ${cron}`);
    } catch (err) {
      this.logger.error(`Failed to register the scheduled backups sweep: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** For each company with a backup schedule, as that company: start its backup when due. */
@Processor(BACKUP_SCHEDULE_QUEUE)
export class BackupScheduleProcessor extends WorkerHost {
  private readonly logger = new Logger(BackupScheduleProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly backups: BackupService,
  ) {
    super();
  }

  process(_job: Job) {
    return this.sweep();
  }

  async sweep(now = new Date()) {
    const companies = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companySetting.findMany({
        where: { key: BACKUP_FREQUENCY_KEY, value: { in: ['daily', 'weekly'] } },
        select: { companyId: true },
      }),
    );
    let started = 0;
    for (const { companyId } of companies) {
      try {
        const jobId = await runJobAsCompany('backup-schedule', () => companyId, () => this.backups.startScheduledBackupIfDue(companyId, now), this.logger);
        if (jobId) started++;
      } catch (err) {
        this.logger.error(`Scheduled backup failed to start for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { companies: companies.length, started };
  }
}
