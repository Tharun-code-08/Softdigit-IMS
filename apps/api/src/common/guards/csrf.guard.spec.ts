import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, CsrfGuard, isNativeBearerRequest, NativeOrCsrfGuard } from './csrf.guard';

function fakeContext(request: Partial<Request>): ExecutionContext {
  const req = {
    headers: {},
    cookies: {},
    signedCookies: {},
    ...request,
  } as Partial<Request>;
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

function configWith(originList: string) {
  return {
    get: (key: string, def?: string) => (key === 'WEB_ORIGIN' ? originList : def),
  } as unknown as ConfigService;
}

describe('CsrfGuard', () => {
  it('allows when cookie matches header and origin is allowed', () => {
    const guard = new CsrfGuard(configWith('http://localhost:5173'));
    const ctx = fakeContext({
      headers: { origin: 'http://localhost:5173', [CSRF_HEADER_NAME]: 'tok-123' },
      cookies: { [CSRF_COOKIE_NAME]: 'tok-123' },
    });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('rejects when origin is not in the allowlist', () => {
    const guard = new CsrfGuard(configWith('http://localhost:5173'));
    const ctx = fakeContext({
      headers: { origin: 'https://evil.example', [CSRF_HEADER_NAME]: 'tok-123' },
      cookies: { [CSRF_COOKIE_NAME]: 'tok-123' },
    });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('rejects when CSRF cookie is missing', () => {
    const guard = new CsrfGuard(configWith('http://localhost:5173'));
    const ctx = fakeContext({
      headers: { origin: 'http://localhost:5173', [CSRF_HEADER_NAME]: 'tok-123' },
      cookies: {},
    });
    expect(() => guard.canActivate(ctx)).toThrow(/CSRF/);
  });

  it('rejects when header does not match cookie', () => {
    const guard = new CsrfGuard(configWith('http://localhost:5173'));
    const ctx = fakeContext({
      headers: { origin: 'http://localhost:5173', [CSRF_HEADER_NAME]: 'wrong' },
      cookies: { [CSRF_COOKIE_NAME]: 'tok-123' },
    });
    expect(() => guard.canActivate(ctx)).toThrow(/Invalid CSRF/);
  });

  it('allows non-browser callers (no Origin/Referer)', () => {
    const guard = new CsrfGuard(configWith('http://localhost:5173'));
    const ctx = fakeContext({
      headers: { [CSRF_HEADER_NAME]: 'tok-123' },
      cookies: { [CSRF_COOKIE_NAME]: 'tok-123' },
    });
    expect(guard.canActivate(ctx)).toBe(true);
  });
});

describe('NativeOrCsrfGuard', () => {
  const guard = new NativeOrCsrfGuard(configWith('http://localhost:5173'));
  const bearer = { authorization: 'Bearer abc.def.ghi' };

  it('lets a native bearer request through without the CSRF pair', () => {
    expect(guard.canActivate(fakeContext({ headers: bearer }))).toBe(true);
  });

  it('a browser request (Origin or Referer) still needs the CSRF pair', () => {
    expect(() => guard.canActivate(fakeContext({ headers: { ...bearer, origin: 'http://localhost:5173' } }))).toThrow(/CSRF/);
    expect(() => guard.canActivate(fakeContext({ headers: { ...bearer, referer: 'http://localhost:5173/x' } }))).toThrow(/CSRF/);
    expect(() => guard.canActivate(fakeContext({ headers: { ...bearer, origin: 'https://evil.example' } }))).toThrow(/Origin/);
  });

  it('any session or CSRF cookie means a browser: the CSRF pair is required', () => {
    expect(() => guard.canActivate(fakeContext({ headers: bearer, cookies: { session_id: 'x' } }))).toThrow(/CSRF/);
    expect(() => guard.canActivate(fakeContext({ headers: bearer, signedCookies: { session_id: 'x' } }))).toThrow(/CSRF/);
    expect(() => guard.canActivate(fakeContext({ headers: { ...bearer, [CSRF_HEADER_NAME]: 'no' }, cookies: { [CSRF_COOKIE_NAME]: 'tok' } }))).toThrow(/Invalid CSRF/);
  });

  it('no bearer token: the CSRF pair is required', () => {
    expect(() => guard.canActivate(fakeContext({ headers: {} }))).toThrow(/CSRF/);
    expect(() => guard.canActivate(fakeContext({ headers: { authorization: 'Basic xyz' } }))).toThrow(/CSRF/);
  });

  it('isNativeBearerRequest honours a custom refresh cookie name', () => {
    expect(isNativeBearerRequest({ headers: bearer, cookies: { rt: '1' } } as never, 'rt')).toBe(false);
    expect(isNativeBearerRequest({ headers: bearer, cookies: { other: '1' } } as never, 'rt')).toBe(true);
  });
});

describe('CsrfGuard with prefixed cookies and a missing allowlist', () => {
  const config = (values: Record<string, string>) => ({ get: (key: string, def?: string) => values[key] ?? def }) as unknown as ConfigService;
  const request = (cookies: Record<string, string>, origin = 'https://app.example.com') =>
    fakeContext({ headers: { origin, [CSRF_HEADER_NAME]: 'tok-123' }, cookies });

  it('accepts the __Host- cookie, and the plain one only when the prefixed one is absent', () => {
    const guard = new CsrfGuard(config({ WEB_ORIGIN: 'https://app.example.com' }));
    expect(guard.canActivate(request({ '__Host-csrf_token': 'tok-123' }))).toBe(true);
    expect(guard.canActivate(request({ csrf_token: 'tok-123' }))).toBe(true);
    // A plain-named cookie planted by a sibling host does not override the real one.
    expect(() => guard.canActivate(request({ '__Host-csrf_token': 'real', csrf_token: 'tok-123' }))).toThrow(ForbiddenException);
  });

  it('refuses every browser origin in production when WEB_ORIGIN is not set, but not in development', () => {
    expect(() => new CsrfGuard(config({ NODE_ENV: 'production' })).canActivate(request({ '__Host-csrf_token': 'tok-123' }, 'https://evil.example'))).toThrow(ForbiddenException);
    expect(new CsrfGuard(config({ NODE_ENV: 'development' })).canActivate(request({ csrf_token: 'tok-123' }, 'http://localhost:5173'))).toBe(true);
  });

  it('a request with a prefixed session cookie is never treated as a native bearer request', () => {
    expect(isNativeBearerRequest({ headers: { authorization: 'Bearer x' }, cookies: { '__Secure-session_id': 'r' } } as never, 'session_id')).toBe(false);
    expect(isNativeBearerRequest({ headers: { authorization: 'Bearer x' }, cookies: { '__Host-csrf_token': 'c' } } as never, 'session_id')).toBe(false);
    expect(isNativeBearerRequest({ headers: { authorization: 'Bearer x' }, cookies: {} } as never, 'session_id')).toBe(true);
  });
});
