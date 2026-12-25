import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HrLeaveController } from './hr-leave.controller';
import { LeaveBalancesController } from './leave-balances.controller';
import { LeaveBalancesService } from './leave-balances.service';
import { LeaveCalendarService } from './leave-calendar.service';
import { LEAVE_CREDITS_QUEUE, LeaveCreditsProcessor, LeaveCreditsScheduler } from './leave-credits.jobs';
import { LeaveCreditsService } from './leave-credits.service';
import { LeaveListService } from './leave-list.service';
import { LeaveOpeningController } from './leave-opening.controller';
import { LeaveOpeningService } from './leave-opening.service';
import { LeaveRequestsController } from './leave-requests.controller';
import { LeaveRequestsService } from './leave-requests.service';
import { LeaveTypesController } from './leave-types.controller';
import { LeaveTypesService } from './leave-types.service';
import { LeaveUpkeepService } from './leave-upkeep.service';

/** Leave types with their rules by date, how many days of leave everybody has, and the leave they take. */
@Module({
  imports: [HrOfficeModule, WorkflowEngineModule, BullModule.registerQueue({ name: LEAVE_CREDITS_QUEUE })],
  controllers: [HrLeaveController, LeaveTypesController, LeaveBalancesController, LeaveOpeningController, LeaveRequestsController],
  providers: [
    LeaveTypesService, LeaveBalancesService, LeaveOpeningService, LeaveRequestsService, LeaveListService, LeaveCalendarService,
    LeaveCreditsService, LeaveUpkeepService, LeaveCreditsScheduler, LeaveCreditsProcessor,
  ],
})
export class HrLeaveModule {}
