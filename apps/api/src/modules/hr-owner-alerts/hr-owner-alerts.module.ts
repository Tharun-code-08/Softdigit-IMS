import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { HR_OWNER_ALERTS_QUEUE, HrOwnerAlertsProcessor, HrOwnerAlertsScheduler } from './hr-owner-alerts.jobs';
import { HrOwnerAlertsService } from './hr-owner-alerts.service';

/** The Owner is told of every change to pay and bank details that somebody else made, and to who works here. */
@Module({
  imports: [HrOfficeModule, NotificationsModule, BullModule.registerQueue({ name: HR_OWNER_ALERTS_QUEUE })],
  providers: [HrOwnerAlertsService, HrOwnerAlertsScheduler, HrOwnerAlertsProcessor],
})
export class HrOwnerAlertsModule {}
