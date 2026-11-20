import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthController } from '../../modules/auth/auth.controller';
import { SameOriginGuard } from './csrf.guard';

const guard = new SameOriginGuard({ get: () => 'https://app.example.com,http://127.0.0.1:5200' } as unknown as ConfigService);
const ctx = (headers: Record<string, string>) => ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as never;

describe('SameOriginGuard (login CSRF)', () => {
  it('lets the web app, and callers without Origin or Referer (mobile, CLI), sign in', () => {
    expect(guard.canActivate(ctx({ origin: 'https://app.example.com' }))).toBe(true);
    expect(guard.canActivate(ctx({ referer: 'http://127.0.0.1:5200/login?returnTo=%2F' }))).toBe(true);
    expect(guard.canActivate(ctx({}))).toBe(true);
  });

  it('refuses a form posted from another site', () => {
    expect(() => guard.canActivate(ctx({ origin: 'https://evil.example' }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx({ referer: 'https://app.example.com.evil.example/' }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx({ origin: 'null' }))).toThrow(ForbiddenException);
  });

  it.each(['login', 'inviteAccept', 'mfaLoginVerify', 'passwordResetLinkComplete', 'passwordResetOtpComplete'])('guards AuthController.%s', (method) => {
    const guards = new Reflector().get<unknown[]>('__guards__', (AuthController.prototype as unknown as Record<string, () => unknown>)[method]) ?? [];
    expect(guards).toContain(SameOriginGuard);
  });
});
