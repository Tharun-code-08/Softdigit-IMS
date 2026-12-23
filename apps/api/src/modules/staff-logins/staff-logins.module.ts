import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { StaffLoginsController } from './staff-logins.controller';
import { StaffLoginsService } from './staff-logins.service';
import { StaffPhonesService } from './staff-phones.service';

@Module({
  imports: [AuthModule, BillingModule, WorkflowEngineModule],
  controllers: [StaffLoginsController],
  providers: [StaffLoginsService, StaffPhonesService],
  exports: [StaffPhonesService],
})
export class StaffLoginsModule {}
