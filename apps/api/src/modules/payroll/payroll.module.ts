import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { HiddenPayController } from './hidden-pay.controller';
import { HiddenPayService } from './hidden-pay.service';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';
import { LocalBodiesService } from './setup/local-bodies.service';
import { PaySetupController } from './setup/pay-setup.controller';
import { PaySetupService } from './setup/pay-setup.service';

@Module({
  imports: [HrOfficeModule, WorkflowEngineModule],
  controllers: [PayrollController, HiddenPayController, PaySetupController],
  providers: [PayrollService, HiddenPayService, PaySetupService, LocalBodiesService],
  exports: [PayrollService],
})
export class PayrollModule {}
