import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { HR_MESSAGES_QUEUE, HrMessagesProcessor, HrMessagesScheduler } from './hr-messages.jobs';
import { HrWaitingService } from './hr-waiting.service';
import { MyNoticesController } from './my-notices.controller';
import { MyNoticesService } from './my-notices.service';
import { NotificationChoicesController } from './notification-choices.controller';
import { NotificationChoicesService } from './notification-choices.service';

/** HR and the Owner are told what waits in Approvals, and everybody sees in the HR app what concerns them. Who joins and leaves is told in hr-owner-alerts. */
@Module({
  imports: [WorkflowEngineModule, AttendanceModule, BullModule.registerQueue({ name: HR_MESSAGES_QUEUE })],
  controllers: [MyNoticesController, NotificationChoicesController],
  providers: [HrWaitingService, HrMessagesScheduler, HrMessagesProcessor, MyNoticesService, NotificationChoicesService],
})
export class HrMessagesModule {}
