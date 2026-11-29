import { describe, expect, it } from 'vitest';
import { lastUsed, orderSessions, sessionTitle } from './account-security-rules';
import { googleReturnFromParams, parseGoogleReturn, pendingStillValid } from './auth/google-rules';

const row = (over: Partial<{ id: string; deviceName: string | null; client: string | null; userAgent: string | null; lastSeenAt: string }>) => ({
  id: 'a', deviceName: null, client: null, userAgent: null, lastSeenAt: new Date(0).toISOString(), ...over,
});

describe('Settings › Security (mobile P11)', () => {
  it('names each sign-in plainly', () => {
    expect(sessionTitle(row({ client: 'mobile-app', deviceName: 'Pixel 8' }))).toBe('Pixel 8 · phone app');
    expect(sessionTitle(row({ client: 'mobile-app' }))).toBe('Phone · phone app');
    expect(sessionTitle(row({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' }))).toBe('Chrome on Windows · website');
    expect(sessionTitle(row({ userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit Version/17 Safari/605.1' }))).toBe('Safari on Mac · website');
    expect(sessionTitle(row({ userAgent: 'SoftdigitIMS Tauri Windows', deviceName: 'Office PC' }))).toBe('Office PC · desktop app');
    expect(sessionTitle(row({ deviceName: 'Old phone' }))).toBe('Old phone · app');
    expect(sessionTitle(row({}))).toBe('Browser · website');
  });

  it('says when it was last used', () => {
    const now = Date.parse('2026-11-29T10:00:00Z');
    expect(lastUsed('2026-11-29T09:59:30Z', now)).toBe('Used just now');
    expect(lastUsed('2026-11-29T09:59:00Z', now)).toBe('Used 1 minute ago');
    expect(lastUsed('2026-11-29T09:05:00Z', now)).toBe('Used 55 minutes ago');
    expect(lastUsed('2026-11-29T07:00:00Z', now)).toBe('Used 3 hours ago');
    expect(lastUsed('2026-11-27T10:00:00Z', now)).toBe('Used 2 days ago');
    expect(lastUsed('not a date', now)).toBe('Used just now');
  });

  it('lists this phone first, then the most recently used', () => {
    const rows = [row({ id: 'old', lastSeenAt: '2026-11-01T00:00:00Z' }), row({ id: 'new', lastSeenAt: '2026-11-28T00:00:00Z' }), row({ id: 'me', lastSeenAt: '2026-10-01T00:00:00Z' })];
    expect(orderSessions(rows, 'me').map((r) => r.id)).toEqual(['me', 'new', 'old']);
    expect(orderSessions(rows, null).map((r) => r.id)).toEqual(['new', 'old', 'me']);
  });

  it('a Google tab that connected Google comes back with linked=1 (no code to exchange)', () => {
    expect(parseGoogleReturn('retailims://auth/google?linked=1')).toEqual({ linked: true });
    expect(googleReturnFromParams({ linked: '1' })).toEqual({ linked: true });
    expect(googleReturnFromParams({ linked: 'yes' })).toBeNull();
    expect(pendingStillValid({ verifier: 'v'.repeat(43), purpose: 'link', startedAt: 1000 }, 2000)).toBe(true);
  });
});
