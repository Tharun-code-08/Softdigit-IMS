import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { createHash, createHmac } from 'crypto';

/**
 * Step-up for the Control Center (release 13), built like the phone app's (step-up.ts).
 *
 * A route marked @RequirePlatformStepUp() also needs a platform step-up pass in `X-Platform-Step-Up`: a 5-minute token
 * the server issued after the admin typed a fresh authenticator code or a code emailed to them. The pass is:
 * - signed with its own secret (PLATFORM_STEP_UP_SECRET, or a key derived from JWT_SECRET for this purpose only), so it
 *   is never an access token, a phone-app pass is never one of these, and the reverse;
 * - tied to the admin's sign-in: it names the person and a hash of the bearer token it was issued for, so a pass taken
 *   from one browser session does not work with another sign-in, even of the same person.
 *
 * Apply it after PlatformAdminGuard (`@UseGuards(PlatformAdminGuard, PlatformStepUpGuard)`), and only on changes that
 * move or record money or lock people out: refunds and credit notes, ending a paid period, suspending a shop,
 * resetting two-step verification and switching prices.
 */
export const PLATFORM_STEP_UP_HEADER = 'x-platform-step-up';
export const PLATFORM_STEP_UP_TTL_SECONDS = 5 * 60;
export const PLATFORM_STEP_UP_REQUIRED = 'PLATFORM_STEP_UP_REQUIRED';
const REQUIRE_PLATFORM_STEP_UP = 'requirePlatformStepUp';
const PASS_TYPE = 'platform-step-up';

/** Marks a platform route: it needs a fresh step-up pass for this sign-in. */
export const RequirePlatformStepUp = () => SetMetadata(REQUIRE_PLATFORM_STEP_UP, true);

export class PlatformStepUpRequiredException extends ForbiddenException {
  constructor() {
    super({ statusCode: 403, code: PLATFORM_STEP_UP_REQUIRED, message: 'Confirm it’s you with a code to make this change.' });
  }
}

const jwt = new JwtService();

/** Its own secret when set; otherwise a key derived from JWT_SECRET for this one purpose (never JWT_SECRET itself). */
function passSecret(config: ConfigService): string {
  const own = String(config.get<string>('PLATFORM_STEP_UP_SECRET') ?? '').trim();
  if (own.length >= 32) return own;
  return createHmac('sha256', config.getOrThrow<string>('JWT_SECRET')).update('platform-admin-step-up-pass-v1').digest('base64url');
}

/** The sign-in a pass belongs to: a hash of the bearer token, or null when there is none. */
export function signInFingerprint(authorization: unknown): string | null {
  const value = Array.isArray(authorization) ? authorization[0] : authorization;
  if (typeof value !== 'string' || !value.startsWith('Bearer ') || value.length < 20) return null;
  return createHash('sha256').update(value.slice(7)).digest('base64url').slice(0, 32);
}

export function signPlatformStepUpPass(config: ConfigService, userId: string, signIn: string): { token: string; expiresAt: string } {
  const token = jwt.sign({ sub: userId, sig: signIn, typ: PASS_TYPE }, { secret: passSecret(config), expiresIn: PLATFORM_STEP_UP_TTL_SECONDS });
  return { token, expiresAt: new Date(Date.now() + PLATFORM_STEP_UP_TTL_SECONDS * 1000).toISOString() };
}

export function platformStepUpPassValid(config: ConfigService, token: unknown, userId: string, signIn: string | null): boolean {
  const value = Array.isArray(token) ? token[0] : token;
  if (!signIn || typeof value !== 'string' || value.length > 2048) return false;
  try {
    const payload = jwt.verify<{ sub?: string; sig?: string; typ?: string }>(value, { secret: passSecret(config) });
    return payload.typ === PASS_TYPE && payload.sub === userId && payload.sig === signIn;
  } catch {
    return false;
  }
}

/** For a check that depends on the request body (a real run, not a dry run): throws when the pass is missing. */
export function assertPlatformStepUp(config: ConfigService, headers: Record<string, unknown> | undefined, userId: string | undefined): void {
  if (!userId || !platformStepUpPassValid(config, headers?.[PLATFORM_STEP_UP_HEADER], userId, signInFingerprint(headers?.authorization))) {
    throw new PlatformStepUpRequiredException();
  }
}

/** Guard for @RequirePlatformStepUp() routes. Runs after PlatformAdminGuard, so req.user is the signed-in admin. */
@Injectable()
export class PlatformStepUpGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean>(REQUIRE_PLATFORM_STEP_UP, [context.getHandler(), context.getClass()]);
    if (!required) return true;
    const req = context.switchToHttp().getRequest<{ headers: Record<string, unknown>; user?: { id?: string } }>();
    assertPlatformStepUp(this.config, req.headers, req.user?.id);
    return true;
  }
}
