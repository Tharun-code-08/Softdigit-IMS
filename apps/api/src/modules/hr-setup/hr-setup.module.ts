import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HrHolidaysController } from './hr-holidays.controller';
import { HrHolidaysService } from './hr-holidays.service';
import { HrSetupController } from './hr-setup.controller';
import { HrShopsController } from './hr-shops.controller';
import { HrShopsService } from './hr-shops.service';
import { ShiftsController } from './shifts.controller';
import { ShiftsService } from './shifts.service';

/** What HR sets up before attendance can start: shops and their check-in rules, shifts, and holidays. */
@Module({
  imports: [WorkflowEngineModule],
  controllers: [HrSetupController, HrShopsController, ShiftsController, HrHolidaysController],
  providers: [HrShopsService, ShiftsService, HrHolidaysService],
})
export class HrSetupModule {}
