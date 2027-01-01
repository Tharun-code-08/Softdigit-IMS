/**
 * PDF downloads bypass the API client (the file is written straight to disk), so they need their
 * own sign-in handling (mobile roadmap P15). Pure rules, tested in pdf-rules.test.ts.
 */

/** Seconds since 1970 in the token's `exp` claim, or null when unreadable. */
export function tokenExpiry(token: string | null | undefined): number | null {
  const part = token?.split('.')[1];
  if (!part || typeof atob !== 'function') return null;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === 'number' ? exp : null;
  } catch {
    return null;
  }
}

/** Refresh before downloading when the access token is gone or ends within a minute. */
export function needsFreshToken(token: string | null | undefined, nowMs = Date.now()): boolean {
  if (!token) return true;
  const exp = tokenExpiry(token);
  return exp === null ? false : exp * 1000 - nowMs < 60_000;
}

/** A document number may hold a slash ("INV/26/001"), which a file name cannot. */
export function safeFileName(name: string): string {
  // Control characters are not allowed in a file name either.
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.-]+/, '') || 'document.pdf';
}

/** The download was refused for the sign-in (not for a missing file or a network fault). */
export function isAuthRefusal(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\b401\b|unauthori[sz]ed/i.test(message);
}
