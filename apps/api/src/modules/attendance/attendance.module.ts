import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { StorageModule } from '../../common/storage/storage.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { CheckInRulesController } from './check-in-rules.controller';
import { CheckInRulesService } from './check-in-rules.service';
import { MeService } from './me.service';
import { MyAttendanceController } from './my-attendance.controller';
import { MyAttendanceService } from './my-attendance.service';
import { PUNCH_CLEANUP_QUEUE, PunchCleanupProcessor, PunchCleanupScheduler } from './punch-cleanup.jobs';
import { PunchCleanupService } from './punch-cleanup.service';
import { PunchPhotosService } from './punch-photos.service';
import { PunchesController } from './punches.controller';
import { PunchesService } from './punches.service';

/** How each person checks in, and their check-ins from the HR app with photos, and what the app shows about their days. */
@Module({
  imports: [WorkflowEngineModule, HrOfficeModule, StaffLoginsModule, StorageModule, BullModule.registerQueue({ name: PUNCH_CLEANUP_QUEUE })],
  controllers: [CheckInRulesController, PunchesController, MyAttendanceController],
  providers: [CheckInRulesService, MeService, PunchesService, PunchPhotosService, MyAttendanceService, PunchCleanupService, PunchCleanupScheduler, PunchCleanupProcessor],
})
export class AttendanceModule {}
