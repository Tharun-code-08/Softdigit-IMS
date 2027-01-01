import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { HR_MESSAGES_QUEUE, HrMessagesProcessor, HrMessagesScheduler } from './hr-messages.jobs';
import { HrPushSwitch } from './hr-push-switch.service';
import { HR_PUSH_QUEUE, HrPushProcessor, HrPushScheduler } from './hr-push.jobs';
import { HrPushService } from './hr-push.service';
import { HrWaitingService } from './hr-waiting.service';
import { MyNoticesController } from './my-notices.controller';
import { MyNoticesService } from './my-notices.service';
import { NotificationChoicesController } from './notification-choices.controller';
import { NotificationChoicesService } from './notification-choices.service';
import { PushTokenController } from './push-token.controller';
import { PushTokenService } from './push-token.service';

/** HR and the Owner are told what waits in Approvals, and everybody sees in the HR app what concerns them, and hears of it on their phone. Who joins and leaves is told in hr-owner-alerts. */
@Module({
  imports: [WorkflowEngineModule, AttendanceModule, NotificationsModule, BullModule.registerQueue({ name: HR_MESSAGES_QUEUE }), BullModule.registerQueue({ name: HR_PUSH_QUEUE })],
  controllers: [MyNoticesController, NotificationChoicesController, PushTokenController],
  providers: [HrWaitingService, HrMessagesScheduler, HrMessagesProcessor, MyNoticesService, NotificationChoicesService, PushTokenService, HrPushSwitch, HrPushService, HrPushScheduler, HrPushProcessor],
  exports: [HrPushSwitch],
})
export class HrMessagesModule {}
