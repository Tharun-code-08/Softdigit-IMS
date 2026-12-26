import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { isSwitchedOn } from '../hr-setup/hr-attendance.guard';

/** Closes extra time and work on a holiday while they are switched off, and changes to everybody but a signed-in person. */
@Injectable()
export class HrExtraGuard implements CanActivate {
  constructor(private readonly flags: FeatureFlagsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (await isSwitchedOn(context, this.flags, 'hr-month-close')) return true;
    throw new ForbiddenException({ message: 'This part of HR is not switched on for your company yet.', code: 'NOT_SWITCHED_ON' });
  }
}
