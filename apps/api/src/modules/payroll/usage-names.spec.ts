import { oneNameInUsage } from '../../common/decorators/one-name-in-usage.decorator';
import { HiddenPayController } from './hidden-pay.controller';
import { PayInputsController } from './month/pay-inputs.controller';
import { PayrollController } from './payroll.controller';
import { RunCheckController } from './run/run-check.controller';

it('all steps of a run, and hiding pay, count under one name in the usage of the organisation, which others than the Owner read', () => {
  expect([PayrollController, RunCheckController, PayInputsController, HiddenPayController].map(oneNameInUsage)).toEqual(Array(4).fill('PayrollController'));
});
