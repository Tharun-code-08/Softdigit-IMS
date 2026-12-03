import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { resolveRequestUser } from '../../../common/auth/membership-resolver';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { accessibleShopIds } from '../../../common/utils/shop-scope';

type JwtPayload = { sub: string; sid?: string; pwd?: string; cid?: string | null; dev?: string };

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
      // Pinned, so a token can never pick its own algorithm (ASVS V9.1.2).
      algorithms: ['HS256'],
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
    // An access token belongs to the session that issued it (`sid`) and dies with it: signing out,
    // "sign out other devices", refresh-token reuse and idle expiry revoke the session, and the
    // access token stops working at once instead of living out its 15 minutes (ASVS V7.4.1).
    // A token without one is not an access token (other JWTs signed with JWT_SECRET, such as
    // supplier-deletion links, carry no session).
    const sid = typeof payload.sid === 'string' && payload.sid ? payload.sid : null;
    if (!sid) throw new UnauthorizedException();
    const [user, session] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: payload.sub },
        include: { role: true },
      }),
      this.prisma.session.findUnique({
        where: { id: sid },
        select: { userId: true, revokedAt: true, expiresAt: true },
      }),
    ]);
    // Same rule as refresh: a session without an end date (older rows) has not expired.
    const expired = session?.expiresAt != null && session.expiresAt.getTime() < Date.now();
    if (!session || session.userId !== payload.sub || session.revokedAt || expired) {
      throw new UnauthorizedException();
    }
    if (!user || !user.isActive || user.onboardingRequired) {
      throw new UnauthorizedException();
    }

    const currentPasswordVersion = user.passwordChangedAt?.toISOString() ?? null;
    const tokenPasswordVersion = typeof payload.pwd === 'string' ? payload.pwd : null;
    if (currentPasswordVersion !== tokenPasswordVersion) {
      throw new UnauthorizedException();
    }

    // Company, role and shop come from the membership in the session's active company
    // (`cid`); a token without one resolves to the last-used company, as before.
    const cid = typeof payload.cid === 'string' ? payload.cid : null;
    const resolved = await resolveRequestUser(this.prisma, user, cid);
    if (!resolved) throw new UnauthorizedException();
    // A phone-app session's token names its device: sensitive routes then need a step-up pass (A10).
    if (typeof payload.dev === 'string' && payload.dev) resolved.appDeviceId = payload.dev;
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
