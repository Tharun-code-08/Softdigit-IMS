import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { FeatureFlagsService, type WorkflowFeature } from '../../common/workflow-engine/ops/feature-flags.service';

const READS = new Set(['GET', 'HEAD']);

/** Whether the company has a part of HR. Refuses changes by anybody but a signed-in person. */
export async function isSwitchedOn(context: ExecutionContext, flags: FeatureFlagsService, feature: WorkflowFeature): Promise<boolean> {
  const { user, method } = context.switchToHttp().getRequest<{ user: RequestUser; method: string }>();
  if (!READS.has(method) && (user.apiKeyId || user.supportSessionId)) {
    throw new ForbiddenException('The HR setup can be changed only by a signed-in person of the company.');
  }
  const companyId = requireCompanyId(user);
  // Guards run before the tenant of the request is set, and without one the company's own switch is not found.
  return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await flags.isEnabled(companyId, feature));
}

/** Closes the addresses of the HR setup, the roster, the check-in rules and attendance while attendance is off, and changes to everybody but a signed-in person. */
@Injectable()
export class HrAttendanceGuard implements CanActivate {
  constructor(private readonly flags: FeatureFlagsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (await isSwitchedOn(context, this.flags, 'hr-attendance')) return true;
    throw new ForbiddenException('Attendance is not switched on for your company yet.');
  }
}
