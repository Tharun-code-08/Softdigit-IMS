import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { MeService } from '../attendance/me.service';
import { AuthModule } from '../auth/auth.module';
import { HrFaceModule } from '../hr-face/hr-face.module';
import { HrMessagesModule } from '../hr-messages/hr-messages.module';
import { HrNoticeModule } from '../hr-notice/hr-notice.module';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { HrAppController } from './hr-app.controller';
import { HrAppService } from './hr-app.service';
import { MyProfileController } from './my-profile.controller';
import { MyProfileService } from './my-profile.service';

/** What the HR phone app asks for about the signed-in person. */
@Module({
  imports: [AuthModule, StaffLoginsModule, WorkflowEngineModule, HrMessagesModule, HrNoticeModule, HrFaceModule],
  controllers: [HrAppController, MyProfileController],
  providers: [HrAppService, MeService, MyProfileService],
})
export class HrAppModule {}
