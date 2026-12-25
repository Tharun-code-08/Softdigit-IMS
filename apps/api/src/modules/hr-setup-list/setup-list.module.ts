import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HrNoticeModule } from '../hr-notice/hr-notice.module';
import { HrSetupModule } from '../hr-setup/hr-setup.module';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { SetupListController } from './setup-list.controller';
import { SetupListService } from './setup-list.service';

/** What HR still has to enter before each part can start. */
@Module({
  imports: [WorkflowEngineModule, HrOfficeModule, StaffLoginsModule, HrNoticeModule, HrSetupModule],
  controllers: [SetupListController],
  providers: [SetupListService],
  exports: [SetupListService],
})
export class SetupListModule {}
