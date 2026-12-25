import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { HrOffice } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { inCompany, isSwitchedOn, notSwitchedOn } from '../hr-setup/hr-attendance.guard';

/** Closes leave while it is off, and changes to everybody but a signed-in person. In a company with an HR role only the Owner and HR get in, for reading too. */
@Injectable()
export class HrLeaveGuard implements CanActivate {
  constructor(
    private readonly flags: FeatureFlagsService,
    private readonly hrOffice: HrOffice,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!(await isSwitchedOn(context, this.flags, 'hr-leave'))) throw notSwitchedOn();
    const { user } = context.switchToHttp().getRequest<{ user: RequestUser }>();
    (await inCompany(user, () => this.hrOffice.rulesFor(user))).assertMayChangePeople('Only the Owner and HR see and change leave.');
    return true;
  }
}
