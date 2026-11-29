/**
 * Settings › Security rules (mobile roadmap P11), with no React Native imports so they run in Node
 * tests: how a sign-in is named and when it was last used, in plain words.
 */
export type SessionRow = { id: string; deviceName: string | null; client: string | null; userAgent: string | null; lastSeenAt: string };

/** "Pixel 8 · phone app", "Windows · desktop app", "Chrome on Windows · website". */
export function sessionTitle(s: SessionRow): string {
  const ua = s.userAgent ?? '';
  if (s.client === 'mobile-app') return `${s.deviceName || 'Phone'} · phone app`;
  if (/electron|tauri|softdigit-desktop/i.test(ua)) return `${s.deviceName || platformOf(ua) || 'Computer'} · desktop app`;
  if (s.deviceName) return `${s.deviceName} · app`;
  const browser = /edg\//i.test(ua) ? 'Edge' : /chrome\//i.test(ua) ? 'Chrome' : /firefox\//i.test(ua) ? 'Firefox' : /safari\//i.test(ua) ? 'Safari' : 'Browser';
  const platform = platformOf(ua);
  return `${browser}${platform ? ` on ${platform}` : ''} · website`;
}

function platformOf(ua: string): string | null {
  if (/android/i.test(ua)) return 'Android';
  if (/iphone|ipad|ios/i.test(ua)) return 'iPhone';
  if (/windows/i.test(ua)) return 'Windows';
  if (/mac os|macintosh/i.test(ua)) return 'Mac';
  if (/linux/i.test(ua)) return 'Linux';
  return null;
}

/** "Used just now", "Used 5 minutes ago", "Used 3 hours ago", "Used 2 days ago". */
export function lastUsed(iso: string, nowMs: number): string {
  const ms = nowMs - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 60_000) return 'Used just now';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `Used ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Used ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `Used ${days} day${days === 1 ? '' : 's'} ago`;
}

/** This phone first, then the most recently used. */
export function orderSessions<T extends SessionRow>(rows: T[], currentId: string | null): T[] {
  return [...rows].sort((a, b) => {
    if (a.id === currentId) return -1;
    if (b.id === currentId) return 1;
    return new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime();
  });
}
