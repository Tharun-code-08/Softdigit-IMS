import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { RequestUser } from '../types/request-user';
import { TenantContext } from '../tenant/tenant-context';
import { ConfigResolverService } from './config-resolver.service';
import { MODULE_REGISTRY, ModuleKey } from './module-registry';
import { ModuleRegistryService } from './module-registry.service';
import { REQUIRES_MODULE_KEY } from './requires-module.decorator';

/**
 * Refuses requests to a module the company's business config has disabled
 * (spec §9.1). Hiding a module in the sidebar is not enough; its API must refuse too.
 *
 * Runs after SubscriptionWriteGuard. Guards run before TenantRlsInterceptor, so
 * there is no TenantContext yet: the company comes from the authenticated
 * `request.user`, the same source the interceptor uses, and the config is
 * resolved inside a tenant context built from it.
 *
 * Only the config layer is checked here. Plan and permission limits stay with
 * their own guards, so a tenant with no published config sees no change.
 */
@Injectable()
export class ModuleEnabledGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly resolver: ConfigResolverService,
    private readonly registry: ModuleRegistryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const key = this.reflector.getAllAndOverride<ModuleKey | undefined>(REQUIRES_MODULE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!key) return true;

    const user = context.switchToHttp().getRequest<{ user?: RequestUser }>().user;
    const companyId = user?.companyId;
    // Public routes and platform-wide users have no tenant config to apply.
    if (!companyId) return true;

    const config = await TenantContext.run(
      { companyId, inRLSTx: false, systemAccess: false },
      async () => await this.resolver.resolve({ shopId: user.shopId ?? null }),
    );
    if (!this.registry.isEnabledInConfig(key, config)) {
      throw new ForbiddenException({
        code: 'MODULE_DISABLED',
        message: `${MODULE_REGISTRY[key].label} is not enabled for your organisation`,
        module: key,
      });
    }
    return true;
  }
}
