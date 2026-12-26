import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { AuthModule } from '../auth/auth.module';
import { HrMessagesModule } from '../hr-messages/hr-messages.module';
import { HrNoticeModule } from '../hr-notice/hr-notice.module';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { HrAppController } from './hr-app.controller';
import { HrAppService } from './hr-app.service';

/** What the HR phone app asks for about the signed-in person. */
@Module({
  imports: [AuthModule, StaffLoginsModule, WorkflowEngineModule, HrMessagesModule, HrNoticeModule],
  controllers: [HrAppController],
  providers: [HrAppService],
})
export class HrAppModule {}
