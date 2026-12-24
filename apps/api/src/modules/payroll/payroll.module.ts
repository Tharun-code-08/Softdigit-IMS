import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { HiddenPayController } from './hidden-pay.controller';
import { HiddenPayService } from './hidden-pay.service';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';

@Module({
  imports: [HrOfficeModule],
  controllers: [PayrollController, HiddenPayController],
  providers: [PayrollService, HiddenPayService],
  exports: [PayrollService],
})
export class PayrollModule {}
