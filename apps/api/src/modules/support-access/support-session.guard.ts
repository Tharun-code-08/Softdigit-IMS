import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleName } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { SupportSessionService } from './support-session.service';

/**
 * A support header never creates an impersonated login. It only replaces the
 * request's tenant scope and permissions with an approved, read-only subset.
 * The normal permission guards still run afterwards.
 */
@Injectable()
export class SupportSessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly sessions: SupportSessionService) {}

  async canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const request = context.switchToHttp().getRequest<{ user?: RequestUser; headers?: Record<string, string | string[] | undefined> }>();
    const raw = request.headers?.['x-support-session-id'];
    const sessionId = Array.isArray(raw) ? raw[0] : raw;
    if (!sessionId) return true;
    if (!request.user) throw new ForbiddenException('Authentication is required for support access');
    const grant = await this.sessions.resolveActive(request.user.id, sessionId);
    request.user = {
      ...request.user,
      companyId: grant.companyId,
      shopId: null,
      tenantShopIds: grant.shopIds,
      permissions: grant.permissions,
      role: RoleName.VIEWER,
      supportSessionId: sessionId,
      supportOperatorId: request.user.id,
    };
    return true;
  }
}
