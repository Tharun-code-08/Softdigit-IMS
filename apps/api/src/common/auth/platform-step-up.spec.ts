import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { signStepUpPass } from './step-up';
import {
  PLATFORM_STEP_UP_HEADER,
  PlatformStepUpGuard,
  PlatformStepUpRequiredException,
  RequirePlatformStepUp,
  assertPlatformStepUp,
  platformStepUpPassValid,
  signInFingerprint,
  signPlatformStepUpPass,
} from './platform-step-up';

const config = (extra: Record<string, string> = {}) => new ConfigService({ JWT_SECRET: 'test-jwt-secret-that-is-long-enough', ...extra });
const bearer = 'Bearer eyJhbGciOiJIUzI1NiJ9.access-token-of-admin-sign-in.sig';
const otherBearer = 'Bearer eyJhbGciOiJIUzI1NiJ9.another-sign-in-of-the-same-admin.sig';

describe('platform step-up pass (release 13)', () => {
  it('is valid for the admin and the sign-in it was issued for, and nothing else', () => {
    const c = config();
    const signIn = signInFingerprint(bearer)!;
    const { token, expiresAt } = signPlatformStepUpPass(c, 'admin-1', signIn);
    expect(new Date(expiresAt).getTime() - Date.now()).toBeGreaterThan(4 * 60_000);
    expect(platformStepUpPassValid(c, token, 'admin-1', signIn)).toBe(true);
    expect(platformStepUpPassValid(c, token, 'admin-2', signIn)).toBe(false);
    expect(platformStepUpPassValid(c, token, 'admin-1', signInFingerprint(otherBearer))).toBe(false);
    expect(platformStepUpPassValid(c, token, 'admin-1', null)).toBe(false);
    expect(platformStepUpPassValid(c, 'not-a-token', 'admin-1', signIn)).toBe(false);
    expect(platformStepUpPassValid(c, 'x'.repeat(3000), 'admin-1', signIn)).toBe(false);
  });

  it('uses its own secret: a phone-app pass, or a pass signed with another secret, is refused', () => {
    const c = config();
    const signIn = signInFingerprint(bearer)!;
    const phone = signStepUpPass(c, 'admin-1', signIn).token;
    expect(platformStepUpPassValid(c, phone, 'admin-1', signIn)).toBe(false);
    const own = config({ PLATFORM_STEP_UP_SECRET: 'a-dedicated-platform-step-up-secret-0123456789' });
    const fromOwn = signPlatformStepUpPass(own, 'admin-1', signIn).token;
    expect(platformStepUpPassValid(own, fromOwn, 'admin-1', signIn)).toBe(true);
    expect(platformStepUpPassValid(c, fromOwn, 'admin-1', signIn)).toBe(false);
    // A short PLATFORM_STEP_UP_SECRET is ignored rather than trusted.
    const short = config({ PLATFORM_STEP_UP_SECRET: 'short' });
    expect(platformStepUpPassValid(short, signPlatformStepUpPass(c, 'admin-1', signIn).token, 'admin-1', signIn)).toBe(true);
  });

  it('needs a bearer token to tie the pass to', () => {
    expect(signInFingerprint(undefined)).toBeNull();
    expect(signInFingerprint('Basic abc')).toBeNull();
    expect(signInFingerprint(bearer)).toHaveLength(32);
    expect(signInFingerprint([bearer])).toBe(signInFingerprint(bearer));
  });

  it('assertPlatformStepUp throws the step-up code when the pass is missing or wrong', () => {
    const c = config();
    const token = signPlatformStepUpPass(c, 'admin-1', signInFingerprint(bearer)!).token;
    expect(() => assertPlatformStepUp(c, { authorization: bearer, [PLATFORM_STEP_UP_HEADER]: token }, 'admin-1')).not.toThrow();
    expect(() => assertPlatformStepUp(c, { authorization: bearer }, 'admin-1')).toThrow(PlatformStepUpRequiredException);
    expect(() => assertPlatformStepUp(c, { authorization: otherBearer, [PLATFORM_STEP_UP_HEADER]: token }, 'admin-1')).toThrow(PlatformStepUpRequiredException);
    expect(() => assertPlatformStepUp(c, { authorization: bearer, [PLATFORM_STEP_UP_HEADER]: token }, undefined)).toThrow(PlatformStepUpRequiredException);
    try {
      assertPlatformStepUp(c, {}, 'admin-1');
    } catch (err) {
      expect((err as PlatformStepUpRequiredException).getResponse()).toMatchObject({ code: 'PLATFORM_STEP_UP_REQUIRED' });
    }
  });

  it('the guard only checks marked routes', () => {
    class Routes {
      @RequirePlatformStepUp() marked() {}
      plain() {}
    }
    const c = config();
    const guard = new PlatformStepUpGuard(new Reflector(), c);
    const ctx = (handler: () => void, headers: Record<string, unknown>) =>
      ({ getHandler: () => handler, getClass: () => Routes, switchToHttp: () => ({ getRequest: () => ({ headers, user: { id: 'admin-1' } }) }) }) as never;
    expect(guard.canActivate(ctx(Routes.prototype.plain, {}))).toBe(true);
    expect(() => guard.canActivate(ctx(Routes.prototype.marked, { authorization: bearer }))).toThrow(PlatformStepUpRequiredException);
    const token = signPlatformStepUpPass(c, 'admin-1', signInFingerprint(bearer)!).token;
    expect(guard.canActivate(ctx(Routes.prototype.marked, { authorization: bearer, [PLATFORM_STEP_UP_HEADER]: token }))).toBe(true);
  });
});
