import { afterEach, describe, expect, it } from 'vitest';
import { create } from 'zustand';
import { SIGNED_IN_HINT_COOKIE, hasSignedInHint, hintCookieDomain, setSignedInHint, watchSignedInHint } from './signed-in-hint';

function clearCookies() {
  for (const part of document.cookie.split(';')) {
    const name = part.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; Path=/`;
  }
}

afterEach(clearCookies);

describe('signed-in hint for the landing page', () => {
  it('is shared with the landing page on production hosts and host-only elsewhere', () => {
    expect(hintCookieDomain('app.softdigitconsulting.com')).toBe('softdigitconsulting.com');
    expect(hintCookieDomain('softdigitconsulting.com')).toBe('softdigitconsulting.com');
    expect(hintCookieDomain('127.0.0.1')).toBeUndefined();
    expect(hintCookieDomain('localhost')).toBeUndefined();
    expect(hintCookieDomain('notsoftdigitconsulting.com')).toBeUndefined();
  });

  it('is written and removed with the session', () => {
    setSignedInHint(true, 'localhost');
    expect(hasSignedInHint()).toBe(true);
    expect(document.cookie).toContain(`${SIGNED_IN_HINT_COOKIE}=1`);
    setSignedInHint(false, 'localhost');
    expect(hasSignedInHint()).toBe(false);
  });

  it('follows the auth store: sign-in sets it, logout clears it', () => {
    const store = create<{ accessToken: string | null; user: unknown }>(() => ({ accessToken: null, user: null }));
    const stop = watchSignedInHint(store);
    expect(hasSignedInHint()).toBe(false);
    store.setState({ accessToken: 'token', user: { id: 'u1' } });
    expect(hasSignedInHint()).toBe(true);
    store.setState({ accessToken: null, user: null });
    expect(hasSignedInHint()).toBe(false);
    stop();
  });
});
