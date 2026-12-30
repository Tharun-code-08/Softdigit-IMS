import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { StorageModule } from '../../common/storage/storage.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HrFaceModule } from '../hr-face/hr-face.module';
import { HrNoticeModule } from '../hr-notice/hr-notice.module';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { AttendanceChangesService } from './attendance-changes.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { CheckInRulesController } from './check-in-rules.controller';
import { CheckInRulesService } from './check-in-rules.service';
import { ExtraChangesService } from './extra-changes.service';
import { ExtraController } from './extra.controller';
import { ExtraService } from './extra.service';
import { MeService } from './me.service';
import { MyAttendanceController } from './my-attendance.controller';
import { MyAttendanceService } from './my-attendance.service';
import { MyCorrectionsController } from './my-corrections.controller';
import { MyCorrectionsService } from './my-corrections.service';
import { OpenPunchService } from './open-punch.service';
import { PUNCH_CLEANUP_QUEUE, PunchCleanupProcessor, PunchCleanupScheduler } from './punch-cleanup.jobs';
import { PunchCleanupService } from './punch-cleanup.service';
import { PunchPhotosService } from './punch-photos.service';
import { PunchesController } from './punches.controller';
import { PunchesService } from './punches.service';
import { AttendanceReportsController } from './reports.controller';
import { AttendanceReportsService } from './reports.service';
import { TeamTodayController } from './team-today.controller';
import { TeamTodayService } from './team-today.service';

/** How each person checks in, their check-ins from the HR app with photos, what the app shows about their days, the corrections they ask for, and what HR sees, decides and changes, also of extra time and work on holidays. */
@Module({
  imports: [WorkflowEngineModule, HrOfficeModule, HrFaceModule, HrNoticeModule, StaffLoginsModule, StorageModule, BullModule.registerQueue({ name: PUNCH_CLEANUP_QUEUE })],
  controllers: [AttendanceController, AttendanceReportsController, ApprovalsController, ExtraController, CheckInRulesController, PunchesController, MyAttendanceController, MyCorrectionsController, TeamTodayController],
  providers: [AttendanceService, AttendanceReportsService, AttendanceChangesService, OpenPunchService, CheckInRulesService, MeService, PunchesService, PunchPhotosService, MyAttendanceService, MyCorrectionsService, TeamTodayService, ApprovalsService, ExtraService, ExtraChangesService, PunchCleanupService, PunchCleanupScheduler, PunchCleanupProcessor],
  exports: [ApprovalsService, AttendanceChangesService, MeService, MyAttendanceService],
})
export class AttendanceModule {}
