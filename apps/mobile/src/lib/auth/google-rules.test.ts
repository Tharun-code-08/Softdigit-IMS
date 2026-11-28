import { createHash } from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  GOOGLE_PENDING_MS,
  extractGoogleStep,
  googleErrorMessage,
  googleReturnFromParams,
  parseGoogleReturn,
  parsePending,
  pendingStillValid,
  toBase64Url,
} from './google-rules';

const CODE = 'a'.repeat(21) + '_-' + 'B'.repeat(20); // 43 base64url characters
const VERIFIER = 'v'.repeat(43);

describe('Continue with Google rules (mobile P5)', () => {
  it('makes the PKCE S256 challenge the server checks (base64url, no padding)', () => {
    const digest = createHash('sha256').update(VERIFIER).digest('base64');
    expect(toBase64Url(digest)).toBe(createHash('sha256').update(VERIFIER).digest('base64url'));
    expect(toBase64Url('ab+/cd==')).toBe('ab-_cd');
  });

  it('reads the code or the reason from the address the tab returned to', () => {
    expect(parseGoogleReturn(`retailims://auth/google?code=${CODE}`)).toEqual({ code: CODE });
    expect(parseGoogleReturn(`exp://10.0.2.2:8081/--/auth/google?code=${CODE}#x`)).toEqual({ code: CODE });
    expect(parseGoogleReturn('retailims://auth/google?error=cancelled')).toEqual({ error: 'cancelled' });
  });

  it('ignores anything that is not a well-formed code or reason (stray links)', () => {
    expect(parseGoogleReturn(null)).toBeNull();
    expect(parseGoogleReturn('retailims://auth/google')).toBeNull();
    expect(parseGoogleReturn('retailims://auth/google?code=x')).toBeNull();
    expect(parseGoogleReturn(`retailims://auth/google?code=${CODE}!`)).toBeNull();
    expect(parseGoogleReturn('retailims://auth/google?error=<script>')).toBeNull();
    expect(googleReturnFromParams({ code: [CODE, 'other'] })).toEqual({ code: CODE });
    expect(googleReturnFromParams({})).toBeNull();
  });

  it('a remembered attempt is ours for 10 minutes, with a proper secret and purpose', () => {
    const now = 1_000_000_000;
    expect(pendingStillValid({ verifier: VERIFIER, purpose: 'login', startedAt: now - 1000 }, now)).toBe(true);
    expect(pendingStillValid({ verifier: VERIFIER, purpose: 'signup', startedAt: now - GOOGLE_PENDING_MS }, now)).toBe(true);
    expect(pendingStillValid({ verifier: VERIFIER, purpose: 'login', startedAt: now - GOOGLE_PENDING_MS - 1 }, now)).toBe(false);
    expect(pendingStillValid({ verifier: 'short', purpose: 'login', startedAt: now }, now)).toBe(false);
    expect(pendingStillValid({ verifier: VERIFIER, purpose: 'other' as never, startedAt: now }, now)).toBe(false);
    expect(pendingStillValid({ verifier: VERIFIER, purpose: 'login', startedAt: now + 5000 }, now)).toBe(false);
    expect(pendingStillValid(null, now)).toBe(false);
    expect(parsePending('not json')).toBeNull();
    expect(parsePending(JSON.stringify({ verifier: VERIFIER, purpose: 'login', startedAt: 1 }))).toMatchObject({ purpose: 'login' });
  });

  it('reads the next step from the server answer (with or without the envelope)', () => {
    const step = { ticket: 't'.repeat(43), next: 'link', signupAvailable: true, user: { name: 'Asha', email: 'asha@example.com', picture: null } };
    expect(extractGoogleStep({ success: true, data: step })).toEqual(step);
    expect(extractGoogleStep({ ...step, next: 'signup-offer', signupAvailable: false })).toMatchObject({ next: 'signup-offer', signupAvailable: false });
    expect(extractGoogleStep({ accessToken: 'x', refreshToken: 'y' })).toBeNull();
    expect(extractGoogleStep({ ticket: 'x', next: 'finish' })).toBeNull();
  });

  it('says plainly why Google did not finish', () => {
    expect(googleErrorMessage('cancelled')).toBe('Google sign-in was cancelled.');
    expect(googleErrorMessage('signup-disabled')).toContain('cannot be created');
    expect(googleErrorMessage('anything-else')).toContain('did not finish');
  });
});
