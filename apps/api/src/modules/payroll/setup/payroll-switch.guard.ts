import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { isSwitchedOn } from '../../hr-setup/hr-attendance.guard';

/** Closes the addresses of the new payroll while it is switched off, and changes to everybody but a signed-in person. */
@Injectable()
export class PayrollSwitchGuard implements CanActivate {
  constructor(private readonly flags: FeatureFlagsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (await isSwitchedOn(context, this.flags, 'hr-payroll')) return true;
    throw new ForbiddenException({ message: 'The new payroll is not switched on for your company yet.', code: 'PAYROLL_OFF' });
  }
}
