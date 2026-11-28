/**
 * Per-company session rules (B1.2), kept as company settings:
 * - idle timeout: a refresh is refused once the user has done nothing for this
 *   many hours (0 turns it off). Default 0: people stay signed in until they log out,
 *   unless a company admin sets a limit.
 * - session limit: how many devices one person may be signed in on at once; the
 *   oldest are signed out when a new one starts (0 = no limit). Default 0.
 */
export const IDLE_TIMEOUT_KEY = 'security.idleTimeoutHours';
export const MAX_SESSIONS_KEY = 'security.maxSessionsPerUser';
export const DEFAULT_IDLE_TIMEOUT_HOURS = 0;
export const MAX_IDLE_TIMEOUT_HOURS = 720;
export const MAX_SESSIONS_LIMIT = 20;

export type SessionPolicy = { idleTimeoutHours: number; maxSessionsPerUser: number };

/**
 * A phone app that cannot lock itself (no screen lock, lock off: `X-App-Lock: off`) is signed out
 * after this long without use when its workspace sets no idle limit (mobile roadmap P2: such a
 * phone keeps an idle sign-out; restored after the workspace default became "off").
 */
export const UNLOCKED_PHONE_IDLE_HOURS = 12;

/**
 * The idle limit, in hours, for a session (0 = none):
 * - website and desktop: the workspace's setting (off by default);
 * - phone app with its lock on: none (the lock protects it instead);
 * - phone app that cannot lock: the workspace's setting, or 12 hours when there is none.
 */
export function idleTimeoutHoursFor(policy: SessionPolicy, session: { phoneApp: boolean; appLockOff: boolean }): number {
  if (!session.phoneApp) return policy.idleTimeoutHours;
  if (!session.appLockOff) return 0;
  return policy.idleTimeoutHours > 0 ? policy.idleTimeoutHours : UNLOCKED_PHONE_IDLE_HOURS;
}

function whole(raw: string | undefined, fallback: number, max: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : fallback;
}

/** The policy from the company's stored settings, with defaults for anything missing or invalid. */
export function sessionPolicyFrom(settings: { key: string; value: string }[]): SessionPolicy {
  const get = (key: string) => settings.find((s) => s.key === key)?.value;
  return {
    idleTimeoutHours: whole(get(IDLE_TIMEOUT_KEY), DEFAULT_IDLE_TIMEOUT_HOURS, MAX_IDLE_TIMEOUT_HOURS),
    maxSessionsPerUser: whole(get(MAX_SESSIONS_KEY), 0, MAX_SESSIONS_LIMIT),
  };
}

/**
 * How long the person has been inactive: the later of the session's last known
 * activity and what the browser reports (it counts clicks and keys, so background
 * polling does not keep an unattended tab alive).
 */
export function inactiveMs(lastSeenAt: Date, reportedIdleMs: number | undefined, now = Date.now()): number {
  return Math.max(now - lastSeenAt.getTime(), reportedIdleMs ?? 0);
}

/** The client's idle report, if it is a sane number of milliseconds (at most 31 days). */
export function parseIdleMs(raw: unknown): number | undefined {
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 31 * 24 * 3600_000 ? Math.floor(n) : undefined;
}
