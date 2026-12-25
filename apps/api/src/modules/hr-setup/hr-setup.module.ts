import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HrHolidaysController } from './hr-holidays.controller';
import { HrHolidaysService } from './hr-holidays.service';
import { HrSetupController } from './hr-setup.controller';
import { HrShopsController } from './hr-shops.controller';
import { HrShopsService } from './hr-shops.service';
import { RosterController } from './roster.controller';
import { RosterService } from './roster.service';
import { ShiftsController } from './shifts.controller';
import { ShiftsService } from './shifts.service';

/** What HR sets up before attendance can start: shops and their check-in rules, shifts and holidays; and the roster. */
@Module({
  imports: [WorkflowEngineModule, HrOfficeModule],
  controllers: [HrSetupController, HrShopsController, ShiftsController, HrHolidaysController, RosterController],
  providers: [HrShopsService, ShiftsService, HrHolidaysService, RosterService],
  exports: [HrShopsService, HrHolidaysService],
})
export class HrSetupModule {}
