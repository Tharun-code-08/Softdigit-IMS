import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { resolveRequestUser } from '../../../common/auth/membership-resolver';
import { TenantContext } from '../../../common/tenant/tenant-context';

type JwtPayload = { sub: string; pwd?: string; cid?: string | null };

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
    });
  }

  /**
   * Runs in the auth guard, before TenantRlsInterceptor, so there is no tenant
   * yet: the user is found by the verified token subject with explicit system
   * access, and the company comes from the token's active company (`cid`) and the
   * person's membership there.
   */
  validate(payload: JwtPayload): Promise<RequestUser> {
    return TenantContext.runWithSystemAccess(() => this.load(payload));
  }

  private async load(payload: JwtPayload): Promise<RequestUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { role: true, shop: { select: { companyId: true } } },
    });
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
    return resolved;
  }
}
