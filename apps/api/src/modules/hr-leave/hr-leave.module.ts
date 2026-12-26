import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { MyPermissionController } from '../hr-permission/my-permission.controller';
import { MyPermissionService } from '../hr-permission/my-permission.service';
import { PermissionDecisionsService } from '../hr-permission/permission-decisions.service';
import { PermissionsController } from '../hr-permission/permissions.controller';
import { PermissionsService } from '../hr-permission/permissions.service';
import { DecideRequestsController } from './decide-requests.controller';
import { DecideRequestsService } from './decide-requests.service';
import { HrLeaveController } from './hr-leave.controller';
import { LeaveBalancesController } from './leave-balances.controller';
import { LeaveBalancesService } from './leave-balances.service';
import { LEAVE_CREDITS_QUEUE, LeaveCreditsProcessor, LeaveCreditsScheduler } from './leave-credits.jobs';
import { LeaveCreditsService } from './leave-credits.service';
import { LeaveDecisionsService } from './leave-decisions.service';
import { LeaveListsService } from './leave-lists.service';
import { LeaveOpeningController } from './leave-opening.controller';
import { LeaveOpeningService } from './leave-opening.service';
import { LeaveRequestsController } from './leave-requests.controller';
import { LeaveRequestsService } from './leave-requests.service';
import { LeaveTypesController } from './leave-types.controller';
import { LeaveTypesService } from './leave-types.service';
import { MyLeaveController } from './my-leave.controller';
import { MyLeaveService } from './my-leave.service';
import { REQUEST_UPKEEP_QUEUE, RequestUpkeepProcessor, RequestUpkeepScheduler } from './request-upkeep.jobs';
import { RequestUpkeepService } from './request-upkeep.service';
import { TeamController } from './team.controller';
import { TeamService } from './team.service';
import { LeaveYearsController } from './leave-years.controller';
import { LeaveYearsService } from './leave-years.service';

/** Leave types with their rules by date, how many days of leave everybody has, the leave and the permission that is recorded or asked for, and who decides about a request of any kind. */
@Module({
  imports: [HrOfficeModule, WorkflowEngineModule, AttendanceModule, BullModule.registerQueue({ name: LEAVE_CREDITS_QUEUE }, { name: REQUEST_UPKEEP_QUEUE })],
  controllers: [HrLeaveController, LeaveTypesController, LeaveBalancesController, LeaveOpeningController, LeaveYearsController, LeaveRequestsController, DecideRequestsController, MyLeaveController, TeamController, PermissionsController, MyPermissionController],
  providers: [LeaveTypesService, LeaveBalancesService, LeaveOpeningService, LeaveYearsService, LeaveRequestsService, LeaveListsService, LeaveDecisionsService, DecideRequestsService, MyLeaveService, TeamService, PermissionsService, PermissionDecisionsService, MyPermissionService, LeaveCreditsService, LeaveCreditsScheduler, LeaveCreditsProcessor, RequestUpkeepService, RequestUpkeepScheduler, RequestUpkeepProcessor],
})
export class HrLeaveModule {}
