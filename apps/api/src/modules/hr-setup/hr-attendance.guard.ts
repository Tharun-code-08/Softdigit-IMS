import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { HrOffice } from '../../common/auth/hr-office.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { FeatureFlagsService, type WorkflowFeature } from '../../common/workflow-engine/ops/feature-flags.service';

const READS = new Set(['GET', 'HEAD']);

function asked(context: ExecutionContext): { user: RequestUser; changes: boolean } {
  const { user, method } = context.switchToHttp().getRequest<{ user: RequestUser; method: string }>();
  return { user, changes: !READS.has(method) };
}

/** Guards run before the tenant of the request is set, and without one the company's own switches are not found. */
export function inCompany<T>(user: RequestUser, work: (companyId: string) => Promise<T>): Promise<T> {
  const companyId = requireCompanyId(user);
  return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work(companyId));
}

export const notSwitchedOn = () => new ForbiddenException({ message: 'This part of HR is not switched on for your company yet.', code: 'NOT_SWITCHED_ON' });

/** Refuses changes with an API key or through support access. */
export function assertSignedIn({ apiKeyId, supportSessionId }: RequestUser): void {
  if (apiKeyId || supportSessionId) throw new ForbiddenException('The HR setup can be changed only by a signed-in person of the company.');
}

/** Whether the company has a part of HR. Refuses changes by anybody but a signed-in person. */
export async function isSwitchedOn(context: ExecutionContext, flags: FeatureFlagsService, feature: WorkflowFeature): Promise<boolean> {
  const { user, changes } = asked(context);
  if (changes) assertSignedIn(user);
  return inCompany(user, (companyId) => flags.isEnabled(companyId, feature));
}

/**
 * Closes the addresses of the HR setup, the roster, the check-in rules and attendance while attendance is off. Only a
 * signed-in person changes something there, and in a company with an HR role only the Owner and HR.
 */
@Injectable()
export class HrAttendanceGuard implements CanActivate {
  constructor(
    private readonly flags: FeatureFlagsService,
    private readonly hrOffice: HrOffice,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!(await isSwitchedOn(context, this.flags, 'hr-attendance'))) throw new ForbiddenException('Attendance is not switched on for your company yet.');
    const { user, changes } = asked(context);
    if (changes) (await inCompany(user, () => this.hrOffice.rulesFor(user))).assertMayChangePeople('Only the Owner and HR can change this.');
    return true;
  }
}
