import { describe, expect, it } from 'vitest';
import { isAuthRefusal, needsFreshToken, safeFileName, tokenExpiry } from './pdf-rules';

const jwt = (payload: object) => `h.${btoa(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.s`;

describe('PDF downloads keep the sign-in fresh (mobile P15)', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');

  it('reads the token’s expiry', () => {
    expect(tokenExpiry(jwt({ exp: 1_900_000_000 }))).toBe(1_900_000_000);
    expect(tokenExpiry('not-a-token')).toBeNull();
    expect(tokenExpiry(null)).toBeNull();
  });

  it('refreshes first when the token has ended or ends within a minute', () => {
    expect(needsFreshToken(jwt({ exp: now / 1000 - 5 }), now)).toBe(true);
    expect(needsFreshToken(jwt({ exp: now / 1000 + 30 }), now)).toBe(true);
    expect(needsFreshToken(jwt({ exp: now / 1000 + 600 }), now)).toBe(false);
    expect(needsFreshToken(null, now)).toBe(true);
    expect(needsFreshToken('opaque', now)).toBe(false);
  });

  it('retries only refusals of the sign-in', () => {
    expect(isAuthRefusal(new Error('Unable to download file: 401'))).toBe(true);
    expect(isAuthRefusal(new Error('Unauthorized'))).toBe(true);
    expect(isAuthRefusal(new Error('Unable to download file: 404'))).toBe(false);
    expect(isAuthRefusal(new Error('Network request failed'))).toBe(false);
  });
});

describe('PDF file names', () => {
  it('keeps a slash in a document number out of the file name', () => {
    expect(safeFileName('PO/26/001.pdf')).toBe('PO-26-001.pdf');
    expect(safeFileName('invoice-INV\\7.pdf')).toBe('invoice-INV-7.pdf');
    expect(safeFileName('../x.pdf')).toBe('x.pdf');
    expect(safeFileName('///')).toBe('document.pdf');
  });
});
