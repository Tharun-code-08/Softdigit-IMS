import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HrMonthsController } from './hr-months.controller';
import { HrMonthsService } from './hr-months.service';
import { LockedDaysService } from './locked-days.service';

/** Closing a month: what is still open in it, the copy of its days, opening it again, and changes to a day that is paid. Payroll reads pay-days.ts. */
@Module({
  imports: [HrOfficeModule, WorkflowEngineModule],
  controllers: [HrMonthsController],
  providers: [HrMonthsService, LockedDaysService],
})
export class HrMonthsModule {}
