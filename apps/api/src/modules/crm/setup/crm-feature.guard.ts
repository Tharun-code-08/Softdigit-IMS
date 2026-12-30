import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { assertFeature, type CrmFeatureKey } from './crm-features';
import { CrmSetupService } from './crm-setup.service';

const FEATURE = 'crm:feature';
/** The route belongs to a feature that a company's setup can switch off. */
export const CrmFeature = (feature: CrmFeatureKey) => SetMetadata(FEATURE, feature);

@Injectable()
export class CrmFeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly setups: CrmSetupService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<CrmFeatureKey | undefined>(FEATURE, [context.getHandler(), context.getClass()]);
    if (!feature) return true;
    const companyId = requireCompanyId(context.switchToHttp().getRequest<{ user: RequestUser }>().user);
    // Guards run before the request has its company for row-level security.
    const { document } = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await this.setups.live(companyId));
    assertFeature(document, feature);
    return true;
  }
}
