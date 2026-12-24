import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HrSettingsController } from './hr-settings.controller';
import { HrSettingsService } from './hr-settings.service';

/** The settings of HR for the whole company. Other parts read them with ruleOn and hrContact, which need no module. */
@Module({
  imports: [WorkflowEngineModule, HrOfficeModule],
  controllers: [HrSettingsController],
  providers: [HrSettingsService],
})
export class HrSettingsModule {}
