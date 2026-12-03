import {
  authCookieSecure,
  hasAnyCookie,
  hostCookieName,
  hostCookieNames,
  readFirstCookie,
  secureCookieName,
  secureCookieNames,
} from './auth-cookies';

const config = (values: Record<string, string | undefined>) => ({ get: (key: string, def?: unknown) => values[key] ?? def }) as never;

describe('auth cookie names and Secure flag (ASVS V3.3.1)', () => {
  it('is Secure in production, for SameSite=None, and whenever the app is served over https', () => {
    expect(authCookieSecure(config({ NODE_ENV: 'production' }))).toBe(true);
    expect(authCookieSecure(config({ NODE_ENV: 'development' }), 'none')).toBe(true);
    expect(authCookieSecure(config({ NODE_ENV: 'staging', APP_BASE_URL: 'https://staging.example.com' }))).toBe(true);
    expect(authCookieSecure(config({ NODE_ENV: 'staging', WEB_ORIGIN: 'http://localhost:5173, https://staging.example.com' }))).toBe(true);
    expect(authCookieSecure(config({ NODE_ENV: 'development', WEB_ORIGIN: 'http://localhost:5173' }), 'lax')).toBe(false);
  });

  it('prefixes only over https, and never twice', () => {
    expect(hostCookieName('csrf_token', true)).toBe('__Host-csrf_token');
    expect(secureCookieName('session_id', true)).toBe('__Secure-session_id');
    expect(hostCookieName('csrf_token', false)).toBe('csrf_token');
    expect(secureCookieName('__Secure-custom', true)).toBe('__Secure-custom');
    expect(secureCookieNames('session_id')).toEqual(['__Secure-session_id', 'session_id']);
    expect(hostCookieNames('csrf_token')).toEqual(['__Host-csrf_token', 'csrf_token']);
  });

  it('reads the prefixed cookie first and falls back to the old plain name only when it is absent', () => {
    const names = hostCookieNames('csrf_token');
    expect(readFirstCookie({ cookies: { csrf_token: 'old', '__Host-csrf_token': 'new' } }, names)).toBe('new');
    expect(readFirstCookie({ cookies: { csrf_token: 'old' } }, names)).toBe('old');
    expect(readFirstCookie({ cookies: {} }, names)).toBeUndefined();
  });

  it('does not fall back to a plain-named cookie when the prefixed one is present but unusable', () => {
    // A tampered signed cookie arrives as `false`; a sibling host could have planted the plain one.
    const req = { signedCookies: { '__Secure-session_id': false }, cookies: { session_id: 'planted' } } as never;
    expect(readFirstCookie(req, secureCookieNames('session_id'))).toBeUndefined();
  });

  it('prefers the signed jar and sees cookies under either name', () => {
    expect(readFirstCookie({ signedCookies: { '__Secure-session_id': 'signed' }, cookies: {} }, secureCookieNames('session_id'))).toBe('signed');
    expect(hasAnyCookie({ cookies: { '__Host-csrf_token': 'x' } }, hostCookieNames('csrf_token'))).toBe(true);
    expect(hasAnyCookie({ cookies: {} }, hostCookieNames('csrf_token'))).toBe(false);
  });
});
