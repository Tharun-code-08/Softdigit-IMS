import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { BankYes } from '../hr-notice/bank-yes.service';
import { BankAccountsController } from './accounts/bank-accounts.controller';
import { BankAccountsService } from './accounts/bank-accounts.service';
import { BookAccountsService } from './books/book-accounts.service';
import { PayrollBooksController } from './books/books.controller';
import { PayrollBooks } from './books/payroll-books.service';
import { HiddenPayController } from './hidden-pay.controller';
import { HiddenPayService } from './hidden-pay.service';
import { PayInputsController } from './month/pay-inputs.controller';
import { PayInputsService } from './month/pay-inputs.service';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';
import { LocalBodiesService } from './setup/local-bodies.service';
import { PaySetupController } from './setup/pay-setup.controller';
import { PaySetupService } from './setup/pay-setup.service';
import { CoversService } from './statutory/covers.service';
import { EmployeePayController } from './statutory/employee-pay.controller';
import { EmployeePayService } from './statutory/employee-pay.service';

@Module({
  imports: [HrOfficeModule, WorkflowEngineModule],
  controllers: [PayrollController, HiddenPayController, PaySetupController, EmployeePayController, BankAccountsController, PayInputsController, PayrollBooksController],
  providers: [PayrollService, HiddenPayService, PaySetupService, LocalBodiesService, EmployeePayService, CoversService, BankAccountsService, BankYes, PayInputsService, PayrollBooks, BookAccountsService],
  exports: [PayrollService],
})
export class PayrollModule {}
