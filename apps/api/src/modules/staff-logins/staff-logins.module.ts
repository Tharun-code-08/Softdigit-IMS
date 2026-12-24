import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { StaffLoginsController } from './staff-logins.controller';
import { StaffLoginsService } from './staff-logins.service';
import { StaffPhonesService } from './staff-phones.service';

@Module({
  imports: [AuthModule, BillingModule, HrOfficeModule, WorkflowEngineModule],
  controllers: [StaffLoginsController],
  providers: [StaffLoginsService, StaffPhonesService],
  exports: [StaffLoginsService, StaffPhonesService],
})
export class StaffLoginsModule {}
