import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { StorageModule } from '../../common/storage/storage.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { AttendanceChangesService } from './attendance-changes.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { CheckInRulesController } from './check-in-rules.controller';
import { CheckInRulesService } from './check-in-rules.service';
import { MeService } from './me.service';
import { MyAttendanceController } from './my-attendance.controller';
import { MyAttendanceService } from './my-attendance.service';
import { OpenPunchService } from './open-punch.service';
import { PUNCH_CLEANUP_QUEUE, PunchCleanupProcessor, PunchCleanupScheduler } from './punch-cleanup.jobs';
import { PunchCleanupService } from './punch-cleanup.service';
import { PunchPhotosService } from './punch-photos.service';
import { PunchesController } from './punches.controller';
import { PunchesService } from './punches.service';

/** How each person checks in, their check-ins from the HR app with photos, what the app shows about their days, and what HR sees and changes. */
@Module({
  imports: [WorkflowEngineModule, HrOfficeModule, StaffLoginsModule, StorageModule, BullModule.registerQueue({ name: PUNCH_CLEANUP_QUEUE })],
  controllers: [AttendanceController, CheckInRulesController, PunchesController, MyAttendanceController],
  providers: [AttendanceService, AttendanceChangesService, OpenPunchService, CheckInRulesService, MeService, PunchesService, PunchPhotosService, MyAttendanceService, PunchCleanupService, PunchCleanupScheduler, PunchCleanupProcessor],
})
export class AttendanceModule {}
