import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { AttendanceService } from '../attendance/attendance.service';
import { HrNoticeModule } from '../hr-notice/hr-notice.module';
import { SetupListModule } from '../hr-setup-list/setup-list.module';
import { PayrollModule } from '../payroll/payroll.module';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { HomeController } from './home.controller';
import { HomeService } from './home.service';
import { OwnerHomeService } from './owner-home.service';

/** The first page of HR. It keeps nothing itself: each number comes from the part it is about. */
@Module({
  imports: [WorkflowEngineModule, HrOfficeModule, StaffLoginsModule, HrNoticeModule, SetupListModule, PayrollModule],
  controllers: [HomeController],
  providers: [HomeService, OwnerHomeService, AttendanceService],
})
export class HrHomeModule {}
