import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ALERT_CHECKS_QUEUE, AlertChecksProcessor, AlertChecksScheduler } from './alert-checks.jobs';
import { AlertChecksService } from './alert-checks.service';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';

@Module({
  imports: [NotificationsModule, EmailNotificationsModule, BullModule.registerQueue({ name: ALERT_CHECKS_QUEUE })],
  controllers: [AlertsController],
  providers: [AlertsService, AlertChecksService, AlertChecksScheduler, AlertChecksProcessor],
  exports: [AlertsService],
})
export class AlertsModule {}
