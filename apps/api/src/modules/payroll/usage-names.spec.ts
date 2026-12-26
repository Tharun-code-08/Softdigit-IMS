import { oneNameInUsage } from '../../common/decorators/one-name-in-usage.decorator';
import { HiddenPayController } from './hidden-pay.controller';
import { PayInputsController } from './month/pay-inputs.controller';
import { AdvancesController } from './owed/advances.controller';
import { RunPaymentsController } from './payments/run-payments.controller';
import { PayrollController } from './payroll.controller';
import { RunCheckController } from './run/run-check.controller';

it('all steps of a run, what people owe, and hiding pay, count under one name in the usage of the organisation, which others than the Owner read', () => {
  expect([PayrollController, RunCheckController, PayInputsController, AdvancesController, RunPaymentsController, HiddenPayController].map(oneNameInUsage)).toEqual(Array(6).fill('PayrollController'));
});
