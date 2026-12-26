import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { BankYes } from '../hr-notice/bank-yes.service';
import { BankAccountsController } from './accounts/bank-accounts.controller';
import { BankAccountsService } from './accounts/bank-accounts.service';
import { BookAccountsService } from './books/book-accounts.service';
import { PayrollBooksController } from './books/books.controller';
import { PayrollBooks } from './books/payroll-books.service';
import { PayChangesController } from './changes/pay-changes.controller';
import { PayChangesService } from './changes/pay-changes.service';
import { DueFilesService } from './dues/due-files.service';
import { DueListsService } from './dues/due-lists.service';
import { DuesController } from './dues/dues.controller';
import { DueBooks } from './dues/due-books';
import { DuesService } from './dues/dues.service';
import { HiddenPayController } from './hidden-pay.controller';
import { HiddenPayService } from './hidden-pay.service';
import { PayInputsController } from './month/pay-inputs.controller';
import { PayInputsService } from './month/pay-inputs.service';
import { AdvancesController } from './owed/advances.controller';
import { AdvancesService } from './owed/advances.service';
import { RunPaymentsController } from './payments/run-payments.controller';
import { RunPaymentsService } from './payments/run-payments.service';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';
import { PayslipsModule } from './payslips/payslips.module';
import { OpeningTotalsController } from './opening/opening-totals.controller';
import { OpeningTotalsService } from './opening/opening-totals.service';
import { PayReportsController } from './reports/pay-reports.controller';
import { PayReportsService } from './reports/pay-reports.service';
import { RunCheckController } from './run/run-check.controller';
import { LocalBodiesService } from './setup/local-bodies.service';
import { PaySetupController } from './setup/pay-setup.controller';
import { PaySetupService } from './setup/pay-setup.service';
import { CoversService } from './statutory/covers.service';
import { EmployeePayController } from './statutory/employee-pay.controller';
import { EmployeePayService } from './statutory/employee-pay.service';
import { TrialController } from './trial/trial.controller';
import { TrialService } from './trial/trial.service';

@Module({
  imports: [HrOfficeModule, WorkflowEngineModule, PayslipsModule],
  controllers: [
    PayrollController, HiddenPayController, PaySetupController, EmployeePayController, BankAccountsController, OpeningTotalsController, PayChangesController, PayInputsController,
    RunCheckController, RunPaymentsController, TrialController, AdvancesController, DuesController, PayReportsController, PayrollBooksController,
  ],
  providers: [
    PayrollService, HiddenPayService, PaySetupService, LocalBodiesService, EmployeePayService, CoversService, BankAccountsService, BankYes, OpeningTotalsService, PayChangesService, PayInputsService,
    RunPaymentsService, TrialService, AdvancesService, DuesService, DueFilesService, DueListsService, PayReportsService, PayrollBooks, BookAccountsService, DueBooks,
  ],
  exports: [PayrollService],
})
export class PayrollModule {}
