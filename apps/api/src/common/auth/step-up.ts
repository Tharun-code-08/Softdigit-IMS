import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { createHmac } from 'crypto';

/**
 * Step-up before sensitive actions in the phone app (mobile roadmap A10).
 *
 * Access tokens of phone-app sessions carry the phone's device id (`dev`). A route marked
 * @RequireStepUp() then also needs a step-up pass (`X-Step-Up`): a 5-minute token the server
 * issued after the phone signed a challenge with its device key (fingerprint / face / PIN), or
 * after an authenticator or emailed code. The pass works only for that person on that phone.
 * Website, desktop and old-app tokens have no `dev`, so nothing changes for them.
 */
export const STEP_UP_HEADER = 'x-step-up';
export const STEP_UP_TTL_SECONDS = 5 * 60;
export const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';
const REQUIRE_STEP_UP = 'requireStepUp';
const PASS_TYPE = 'step-up';

/** Marks a route: phone-app sessions need a fresh step-up pass. */
export const RequireStepUp = () => SetMetadata(REQUIRE_STEP_UP, true);

export class StepUpRequiredException extends ForbiddenException {
  constructor() {
    super({ statusCode: 403, code: STEP_UP_REQUIRED, message: 'Confirm it’s you to continue.' });
  }
}

const jwt = new JwtService();

/**
 * Passes are signed with a key derived from JWT_SECRET, never JWT_SECRET itself, so a pass can
 * never be used as an access token (and an access token never as a pass).
 */
function passSecret(config: ConfigService): string {
  return createHmac('sha256', config.getOrThrow<string>('JWT_SECRET')).update('mobile-step-up-pass-v1').digest('base64url');
}

export function signStepUpPass(config: ConfigService, userId: string, deviceId: string): { token: string; expiresAt: string } {
  const token = jwt.sign({ sub: userId, dev: deviceId, typ: PASS_TYPE }, { secret: passSecret(config), expiresIn: STEP_UP_TTL_SECONDS });
  return { token, expiresAt: new Date(Date.now() + STEP_UP_TTL_SECONDS * 1000).toISOString() };
}

export function stepUpPassValid(config: ConfigService, token: unknown, userId: string, deviceId: string): boolean {
  if (typeof token !== 'string' || token.length > 2048) return false;
  try {
    const payload = jwt.verify<{ sub?: string; dev?: string; typ?: string }>(token, { secret: passSecret(config) });
    return payload.typ === PASS_TYPE && payload.sub === userId && payload.dev === deviceId;
  } catch {
    return false;
  }
}

/** For a check that depends on the request (e.g. only money approvals): throws when the pass is missing. */
export function assertStepUp(config: ConfigService, headers: Record<string, unknown> | undefined, user: { id: string; appDeviceId?: string } | undefined): void {
  if (!user?.appDeviceId) return;
  if (!stepUpPassValid(config, headers?.[STEP_UP_HEADER], user.id, user.appDeviceId)) throw new StepUpRequiredException();
}

/** The phone-app device behind a bearer token, or null (website, desktop, old app, or no valid token). */
function phoneSession(config: ConfigService, authorization: unknown): { sub: string; dev: string } | null {
  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) return null;
  try {
    const payload = jwt.verify<{ sub?: string; dev?: string }>(authorization.slice(7), { secret: config.getOrThrow<string>('JWT_SECRET') });
    return typeof payload.sub === 'string' && typeof payload.dev === 'string' && payload.dev ? { sub: payload.sub, dev: payload.dev } : null;
  } catch {
    return null;
  }
}

/**
 * Global guard for @RequireStepUp() routes. It reads the bearer token itself, so it does not depend
 * on running after the auth guard; an invalid token is left for the auth guard to refuse.
 */
@Injectable()
export class StepUpGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean>(REQUIRE_STEP_UP, [context.getHandler(), context.getClass()]);
    if (!required) return true;
    const req = context.switchToHttp().getRequest<{ headers: Record<string, unknown> }>();
    const phone = phoneSession(this.config, req.headers?.authorization);
    if (!phone) return true;
    if (!stepUpPassValid(this.config, req.headers?.[STEP_UP_HEADER], phone.sub, phone.dev)) throw new StepUpRequiredException();
    return true;
  }
}
