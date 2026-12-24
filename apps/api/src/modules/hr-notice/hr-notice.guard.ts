import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { noticeOff, signedInOnly } from './notice-refusals';

const READS = new Set(['GET', 'HEAD']);

/** Closes the addresses of the privacy notice while it is off, and changes to everybody but a signed-in person. */
@Injectable()
export class HrNoticeGuard implements CanActivate {
  constructor(private readonly flags: FeatureFlagsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user, method } = context.switchToHttp().getRequest<{ user: RequestUser; method: string }>();
    if (!READS.has(method) && (user.apiKeyId || user.supportSessionId)) throw signedInOnly();
    const companyId = requireCompanyId(user);
    // Guards run before the tenant of the request is set, and without one the company's own switch is not found.
    const on = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await this.flags.isEnabled(companyId, 'hr-notice'));
    if (!on) throw noticeOff();
    return true;
  }
}
