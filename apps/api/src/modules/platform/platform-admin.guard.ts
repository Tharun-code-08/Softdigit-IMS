import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecurityEventsService } from '../../common/security/security-events.service';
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
 * active and has two-step verification on, and the request is not a tenant support session. A sign-in that came back by
 * itself on a new phone asked for no second step, so it does not count. Checked on the server for every platform route;
 * the admin app's own gate is only for display.
 *
 * An allowlisted address can only reach an account through a verified inbox: tenants cannot create or invite one
 * (assertNotPlatformAdminEmail), and self sign-up and Google sign-in prove the inbox.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    @Optional() private readonly securityEvents?: SecurityEventsService,
  ) {}

  /**
   * Every refusal is recorded as a security event (release 8): who (the account id, never the address), why
   * (a reason code), the route pattern and the address. A spike opens an operations alert.
   */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{ user?: RequestUser; route?: { path?: string }; originalUrl?: string; url?: string }>();
    try {
      return await this.check(req.user);
    } catch (error) {
      if (error instanceof ForbiddenException) {
        void this.securityEvents?.record({
          kind: 'platform_admin_denied',
          userId: req.user?.id ?? null,
          companyId: req.user?.companyId ?? null,
          path: req.route?.path ?? req.originalUrl ?? req.url ?? null,
          detail: denialCode(error),
        });
      }
      throw error;
    }
  }

  private async check(user: RequestUser | undefined): Promise<boolean> {
    if (user?.supportSessionId) {
      throw new ForbiddenException({ code: 'PLATFORM_SUPPORT_SESSION', message: 'Platform administration is unavailable during tenant support access' });
    }
    if (!user?.email) throw new ForbiddenException(NOT_ADMIN);

    const allowlist = parsePlatformAdminEmailsFromConfig(this.config);
    if (allowlist.size === 0) {
      throw new ForbiddenException({ code: 'PLATFORM_ALLOWLIST_UNSET', message: 'Platform admin allowlist is not configured (PLATFORM_ADMIN_EMAILS)' });
    }
    if (!isPlatformAdminEmail(user.email, allowlist)) throw new ForbiddenException(NOT_ADMIN);
    if (!platformAdminMfaRequired(this.config)) return true;
    return this.requireTwoStep(user);
  }

  /** Read fresh from the database: two-step can be turned off after the token was issued. */
  private async requireTwoStep(user: Pick<RequestUser, 'id' | 'appDeviceId' | 'sessionId'>): Promise<boolean> {
    const { id: userId, appDeviceId, sessionId } = user;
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
    // Only a sign-in of a phone app can have come back by itself.
    if (appDeviceId && sessionId) {
      const session = await TenantContext.runWithSystemAccess(() =>
        this.prisma.session.findUnique({ where: { id: sessionId }, select: { restoredFromId: true } }),
      );
      if (session?.restoredFromId) throw new ForbiddenException({ code: 'SIGN_IN_AGAIN', message: 'For this, sign out and sign in once more.' });
    }
    return true;
  }
}

/** The reason code kept with a denial: the error's code, or "not_admin". */
function denialCode(error: ForbiddenException): string {
  const body = error.getResponse();
  const code = typeof body === 'object' && body && 'code' in body ? String((body as { code: unknown }).code) : null;
  return (code ?? 'NOT_PLATFORM_ADMIN').slice(0, 60);
}
