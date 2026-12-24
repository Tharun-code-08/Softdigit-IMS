import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { loadAuthSnapshot } from '../../../common/auth/auth-snapshot';
import { resolveRequestUser } from '../../../common/auth/membership-resolver';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { accessibleShopIds } from '../../../common/utils/shop-scope';

type JwtPayload = { sub: string; pwd?: string; cid?: string | null; dev?: string; sid?: string; iat?: number };

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
      passReqToCallback: true,
    });
  }

  /**
   * Runs in the auth guard, before TenantRlsInterceptor, so there is no tenant
   * yet: the user is found by the verified token subject with explicit system
   * access, and the company comes from the token's active company (`cid`) and the
   * person's membership there.
   */
  validate(req: { headers?: Record<string, unknown> }, payload: JwtPayload): Promise<RequestUser> {
    return TenantContext.runWithSystemAccess(async () => withWorkingShop(await this.load(payload), req?.headers?.['x-shop-id']));
  }

  private async load(payload: JwtPayload): Promise<RequestUser> {
    const cid = typeof payload.cid === 'string' ? payload.cid : null;
    const snapshot = await loadAuthSnapshot(this.prisma, payload.sub, cid);
    const user = snapshot?.user;
    if (!user || !user.isActive || user.onboardingRequired) {
      throw new UnauthorizedException();
    }

    const currentPasswordVersion = user.passwordChangedAt?.toISOString() ?? null;
    const tokenPasswordVersion = typeof payload.pwd === 'string' ? payload.pwd : null;
    if (currentPasswordVersion !== tokenPasswordVersion) {
      throw new UnauthorizedException();
    }

    // "End every session" (Control Center) also refuses access tokens issued before it, without waiting for them to
    // expire. Whole seconds: a token from the same second as the cut-off is still accepted.
    if (accessTokenRevoked(user.sessionsRevokedAt, payload.iat)) throw new UnauthorizedException();

    // Company, role and shop come from the membership in the session's active company
    // (`cid`); a token without one resolves to the last-used company, as before.
    const resolved = await resolveRequestUser(snapshot.db, user, cid);
    if (!resolved) throw new UnauthorizedException();
    // A phone-app session's token names its device: sensitive routes then need a step-up pass (A10).
    if (typeof payload.dev === 'string' && payload.dev) resolved.appDeviceId = payload.dev;
    if (typeof payload.sid === 'string' && payload.sid) resolved.sessionId = payload.sid;
    return resolved;
  }
}

/**
 * B6.1b: a person with several shops picks a working shop in the header switcher; the web sends it as
 * X-Shop-Id, and it becomes the request's shopId (what forms and lists default to). It must be one of
 * the shops they may act in, else the home shop stays. It is a default, never a permission: the
 * accessible set, and any role-in-shop narrowing, are unchanged.
 */
export function withWorkingShop(user: RequestUser, header: unknown): RequestUser {
  const working = Array.isArray(header) ? header[0] : header;
  if (typeof working !== 'string' || !working || working === user.shopId) return user;
  if (!accessibleShopIds(user).includes(working)) return user;
  return { ...user, shopId: working, homeShopId: user.shopId };
}

/** True when the token was issued in a whole second before the user's sessions were all ended. */
export function accessTokenRevoked(sessionsRevokedAt: Date | null | undefined, iat: number | undefined): boolean {
  if (!sessionsRevokedAt) return false;
  if (typeof iat !== 'number') return true;
  return iat < Math.floor(sessionsRevokedAt.getTime() / 1000);
}
