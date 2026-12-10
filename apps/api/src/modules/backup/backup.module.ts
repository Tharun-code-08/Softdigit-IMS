import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BackupController } from './backup.controller';
import { BackupProcessor } from './backup.processor';
import { BackupService } from './backup.service';
import { GoogleDriveService } from './google-drive.service';
import { TenantBackupService } from './tenant-backup.service';
import { BillingModule } from '../billing/billing.module';
import { AuditModule } from '../audit/audit.module';
import { BACKUP_QUEUE } from './backup.constants';
import { BACKUP_SCHEDULE_QUEUE, BackupScheduleProcessor, BackupScheduleScheduler } from './backup-schedule.jobs';
import { MailModule } from '../../common/mail/mail.module';
import { EmailSendersModule } from '../email-senders/email-senders.module';

@Module({
  imports: [BullModule.registerQueue({ name: BACKUP_QUEUE }, { name: BACKUP_SCHEDULE_QUEUE }), BillingModule, AuditModule, MailModule, EmailSendersModule],
  controllers: [BackupController],
  providers: [BackupService, BackupProcessor, GoogleDriveService, TenantBackupService, BackupScheduleScheduler, BackupScheduleProcessor],
  exports: [BackupService],
})
export class BackupModule {}
