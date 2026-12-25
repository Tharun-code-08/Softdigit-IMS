import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { MeService } from '../attendance/me.service';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { BankYes } from './bank-yes.service';
import { HrNoticeController } from './hr-notice.controller';
import { HrNoticeService } from './hr-notice.service';
import { MyNoticeController } from './my-notice.controller';
import { MyNoticeService } from './my-notice.service';
import { NoticePeopleService } from './notice-people.service';

/** The privacy notice for staff: its versions, who has read it, and the same in the HR app. */
@Module({
  imports: [WorkflowEngineModule, HrOfficeModule, StaffLoginsModule],
  controllers: [HrNoticeController, MyNoticeController],
  providers: [BankYes, HrNoticeService, NoticePeopleService, MyNoticeService, MeService],
  exports: [MyNoticeService, NoticePeopleService],
})
export class HrNoticeModule {}
