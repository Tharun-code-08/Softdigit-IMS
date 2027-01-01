/**
 * Phone-app sessions (mobile roadmap slice A1).
 *
 * The new phone app says who it is with `X-Client: mobile-app` and its device id with
 * `X-Device-Id`. Its sessions differ from browser and desktop ones:
 * - the end date slides: every refresh moves it to MOBILE_REFRESH_EXPIRES from now (60 days),
 *   never past MOBILE_SESSION_MAX_AGE from the sign-in (180 days);
 *   A staff login in the HR app has no longest age and follows JWT_REFRESH_EXPIRES (400 days from the last use);
 * - the workspace idle timeout does not sign it out (the app locks itself instead);
 * - one live session per device: signing in again on that phone ends the old one;
 * - a refresh must come from the same device. In both phone apps the token it replaced works again while the new one was
 *   not used (72 hours, same device), and an ended sign-in says why (common/auth/hr-app-refusals.ts).
 * When the app cannot lock (lock turned off, or the phone has no screen lock) it says
 * `X-App-Lock: off` on refresh, and the workspace idle timeout applies again (mobile P2).
 *
 * Requests without the header (the installed app, the desktop app, the website) keep the old
 * rules. The header is ignored when the request carries an Origin or Referer: browsers send
 * those, the native app does not.
 */

export const MOBILE_APP_CLIENT = 'mobile-app';
/** The HR app (Flutter). The same session rules as the first phone app; stored in sessions.client (16 characters). */
export const HR_APP_CLIENT = 'hr-app';
export type SessionClient = typeof MOBILE_APP_CLIENT | typeof HR_APP_CLIENT;

const PHONE_APPS: readonly string[] = [MOBILE_APP_CLIENT, HR_APP_CLIENT];

/** Whether a session or request belongs to one of the phone apps. */
export function isPhoneApp(client: string | null | undefined): client is SessionClient {
  return client != null && PHONE_APPS.includes(client);
}

/**
 * What a build of the phone app can handle, as it says with every request (`X-Client-Capabilities`): `onboarding` = it can
 * show the set-up screens (two-step, plan); `hr` = it has the HR pages, so it also shows the notices of HR; `crm` = the same
 * for the CRM.
 * Not read from the version: an over-the-air update brings new pages to a build and leaves its version as it was.
 */
const CLIENT_CAPABILITIES = ['onboarding', 'hr', 'crm'] as const;
export type ClientCapability = (typeof CLIENT_CAPABILITIES)[number];
const isCapability = (name: string): name is ClientCapability => (CLIENT_CAPABILITIES as readonly string[]).includes(name);

export const DEFAULT_MOBILE_REFRESH_EXPIRES = '60d';
export const DEFAULT_MOBILE_SESSION_MAX_AGE = '180d';

const DAY_MS = 24 * 3600_000;

/** `30m`, `12h` or `60d` in milliseconds; the fallback for anything else. */
export function durationMs(raw: string | undefined | null, fallbackMs: number): number {
  const match = /^(\d+)([mhd])$/.exec((raw ?? '').trim());
  if (!match) return fallbackMs;
  const n = Number(match[1]);
  const unit = match[2] === 'm' ? 60_000 : match[2] === 'h' ? 3600_000 : DAY_MS;
  return n > 0 ? n * unit : fallbackMs;
}

export type AppSessionLimits = { slideMs: number; maxAgeMs: number };

export function appSessionLimits(env: { refresh?: string | null; maxAge?: string | null }): AppSessionLimits {
  const slideMs = durationMs(env.refresh, 60 * DAY_MS);
  const maxAgeMs = durationMs(env.maxAge, 180 * DAY_MS);
  // A max age shorter than the slide would make the slide meaningless: the max age wins.
  return { slideMs: Math.min(slideMs, maxAgeMs), maxAgeMs };
}

/** When a phone-app session ends if it is refreshed (or created) at `now`. */
export function appSessionExpiry(createdAt: Date, now: Date, limits: AppSessionLimits): Date {
  return new Date(Math.min(now.getTime() + limits.slideMs, createdAt.getTime() + limits.maxAgeMs));
}

/** Whole seconds from `now` until `expiresAt`, at least 1 (for the refresh token's own expiry). */
export function secondsUntil(expiresAt: Date, now: Date): number {
  return Math.max(1, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
}

export type NativeClientInfo = {
  client: SessionClient | null;
  deviceId: string | null;
  deviceName: string | null;
  capabilities: ClientCapability[];
  /** The phone app reported that it cannot lock itself (`X-App-Lock: off`). */
  appLockOff: boolean;
};

type HeaderBag = Record<string, string | string[] | undefined>;

const header = (headers: HeaderBag, name: string): string | undefined => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

const DEVICE_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/** Device names are shown in the device list: printable, single line, at most 100 characters. */
export function cleanDeviceName(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    // not encoded: keep as sent
  }
  const cleaned = text.replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  return cleaned || null;
}

/**
 * Reads the native-client headers. Everything is null/empty for browser requests (Origin or
 * Referer present) and for clients that do not send the name of a phone app in `X-Client`, except the device
 * name, which any native sign-in may give (body `deviceName` or `X-Device-Name`).
 */
export function readNativeClient(headers: HeaderBag, bodyDeviceName?: string | null): NativeClientInfo {
  const fromBrowser = Boolean(header(headers, 'origin') || header(headers, 'referer'));
  const deviceName = cleanDeviceName(bodyDeviceName ?? header(headers, 'x-device-name'));
  if (fromBrowser) return { client: null, deviceId: null, deviceName: null, capabilities: [], appLockOff: false };
  const client = header(headers, 'x-client')?.trim().toLowerCase();
  if (!isPhoneApp(client)) return { client: null, deviceId: null, deviceName, capabilities: [], appLockOff: false };
  const rawDevice = header(headers, 'x-device-id')?.trim();
  // The app rules need a device: without a valid id the request keeps the old rules.
  if (!rawDevice || !DEVICE_ID.test(rawDevice)) return { client: null, deviceId: null, deviceName, capabilities: [], appLockOff: false };
  const capabilities = (header(headers, 'x-client-capabilities') ?? '')
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter(isCapability);
  const appLockOff = header(headers, 'x-app-lock')?.trim().toLowerCase() === 'off';
  return { client, deviceId: rawDevice, deviceName, capabilities: [...new Set(capabilities)], appLockOff };
}
