import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { isPlatformAdminEmail, parsePlatformAdminEmailsFromConfig } from './platform-admin.util';

const NOT_ADMIN = 'Platform admin access required. Set PLATFORM_ADMIN_EMAILS on the server and sign in with an allowlisted account.';

/** Whether platform admins must have two-step verification on (PLATFORM_ADMIN_MFA_REQUIRED, on unless set to false). */
export function platformAdminMfaRequired(config: ConfigService): boolean {
  return String(config.get('PLATFORM_ADMIN_MFA_REQUIRED') ?? 'true').trim().toLowerCase() !== 'false';
}

/**
 * Platform admin: the account's email is on PLATFORM_ADMIN_EMAILS (trimmed, case-insensitive, exact), the account is
 * active and has two-step verification on, and the request is not a tenant support session. Checked on the server for
 * every platform route; the admin app's own gate is only for display.
 *
 * An allowlisted address can only reach an account through a verified inbox: tenants cannot create or invite one
 * (assertNotPlatformAdminEmail), and self sign-up and Google sign-in prove the inbox.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    const req = context.switchToHttp().getRequest<{ user?: RequestUser }>();
    const user = req.user;
    if (user?.supportSessionId) {
      throw new ForbiddenException('Platform administration is unavailable during tenant support access');
    }
    if (!user?.email) throw new ForbiddenException(NOT_ADMIN);

    const allowlist = parsePlatformAdminEmailsFromConfig(this.config);
    if (allowlist.size === 0) {
      throw new ForbiddenException('Platform admin allowlist is not configured (PLATFORM_ADMIN_EMAILS)');
    }
    if (!isPlatformAdminEmail(user.email, allowlist)) throw new ForbiddenException(NOT_ADMIN);
    if (!platformAdminMfaRequired(this.config)) return true;
    return this.requireTwoStep(user.id);
  }

  /** Read fresh from the database: two-step can be turned off after the token was issued. */
  private async requireTwoStep(userId: string): Promise<boolean> {
    const account = await TenantContext.runWithSystemAccess(() =>
      this.prisma.user.findUnique({ where: { id: userId }, select: { isActive: true, mfaEnabled: true, deletedAt: true } }),
    );
    if (!account || !account.isActive || account.deletedAt) throw new ForbiddenException(NOT_ADMIN);
    if (!account.mfaEnabled) {
      throw new ForbiddenException({
        code: 'PLATFORM_ADMIN_MFA_REQUIRED',
        message: 'Platform admin accounts must use two-step verification. Turn it on in the main app (Settings, Security), then sign in again.',
      });
    }
    return true;
  }
}
