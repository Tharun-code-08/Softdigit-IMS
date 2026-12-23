import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import { isCompanySuspended, suspendedError } from '../auth/company-suspension';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { RequestUser } from '../types/request-user';

/** Signing out stays possible in a suspended workspace. */
export const SIGN_OUT_PATH = /^\/api\/v1\/auth\/(?:mobile\/)?logout(?:\/|$)/;

/**
 * Refuses every request into a workspace a platform admin suspended (or that was deleted), with 403
 * WORKSPACE_SUSPENDED. Runs after authentication and the support-session guard, so it covers access tokens issued
 * before the suspension and API keys alike. Platform support sessions are let through: they are read-only and are how
 * an admin looks into a suspended tenant.
 */
@Injectable()
export class CompanySuspensionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<{ user?: RequestUser; path?: string }>();
    const user = req.user;
    if (!user?.companyId || user.supportSessionId) return true;
    if (SIGN_OUT_PATH.test(req.path ?? '')) return true;
    if (await isCompanySuspended(this.prisma, user.companyId)) throw suspendedError();
    return true;
  }
}
