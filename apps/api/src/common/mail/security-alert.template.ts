import type { NoticeEmail } from './design/notice';

/**
 * The words of every security email (password changed, new sign-in, two-step sign-in and so on).
 * Pure: SecurityAlertsService decides when to send one; the preview list renders them with sample data.
 */
export type SecurityAlertKind =
  | 'password_changed'
  | 'password_reset'
  | 'new_sign_in'
  | 'account_locked'
  | 'sessions_revoked'
  | 'token_reuse'
  | 'mfa_enabled'
  | 'mfa_disabled'
  | 'mfa_method_changed'
  | 'backup_codes_regenerated'
  | 'backup_code_used'
  | 'google_linked'
  | 'api_key_created'
  | 'email_changed'
  | 'account_unlocked'
  | 'mfa_reset'
  | 'signed_out_by_support';

/** Where and how the change happened, as far as the request tells us. */
export type SecurityAlertContext = {
  ip?: string | null;
  userAgent?: string | null;
  deviceName?: string | null;
  /** Stable id of the device, for "one new-sign-in email per device per day". */
  deviceKey?: string | null;
};

export type SecurityAlertExtra = {
  method?: string | null;
  /** mfa_method_changed: what changed, as a sentence without the full stop. */
  change?: string;
  backupCodesLeft?: number;
  apiKeyName?: string;
  /** email_changed: the address the account moved to, and which side this copy goes to. */
  newEmail?: string;
  oldEmail?: string;
  /** Sends to this address instead of the account's current one (the old address after a change). */
  to?: string;
  lockedUntil?: Date | null;
};


/** A short description of the browser or app from its user agent ("Chrome on Windows"). */
export function describeDevice(userAgent?: string | null, deviceName?: string | null): string {
  if (deviceName?.trim()) return deviceName.trim().slice(0, 80);
  const ua = userAgent ?? '';
  if (!ua) return 'Unknown device';
  if (/softdigit|tauri/i.test(ua)) return 'SoftdigitIMS desktop app';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : /okhttp|Expo|ReactNative/i.test(ua)
              ? 'SoftdigitIMS app'
              : 'A browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iOS/.test(ua)
        ? 'iPhone or iPad'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return os ? `${browser} on ${os}` : browser;
}

export function istTime(date = new Date()): string {
  return `${date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`;
}

export function describeSecurityAlert(
  kind: SecurityAlertKind,
  name: string | null,
  ctx: SecurityAlertContext,
  extra: SecurityAlertExtra,
  origin: string,
  now = new Date(),
): NoticeEmail {
  const when: [string, string] = ['When', istTime(now)];
  // Changes made on someone's behalf (an administrator, a background step) have no device to show.
  const device: [string, string | null] = ['Device', ctx.userAgent || ctx.deviceName ? describeDevice(ctx.userAgent, ctx.deviceName) : null];
  const ip: [string, string | null] = ['IP address', ctx.ip ?? null];
  const reset = { label: 'Reset my password', url: `${origin}/forgot-password`, fallbackLink: false };
  const notYou = (text: string) => ({ text, tone: 'warning' as const });
  const base = { kind: 'security' as const, greetingName: name };

  switch (kind) {
    case 'password_changed':
      return {
        ...base,
        subject: 'Your password was changed – SoftdigitIMS',
        title: 'Your password was changed',
        preheader: 'The password for your SoftdigitIMS account was just changed.',
        paragraphs: ['The password for your SoftdigitIMS account was just changed. Other devices were signed out.'],
        details: [when, device, ip],
        callout: notYou("If you didn't do this, reset your password now and tell your administrator."),
        button: reset,
      };
    case 'password_reset':
      return {
        ...base,
        subject: 'Your password was reset – SoftdigitIMS',
        title: 'Your password was reset',
        preheader: 'Your SoftdigitIMS password was reset with a code or link sent to this address.',
        paragraphs: ['Your password was reset with a code or link sent to this email address. You are signed out on other devices.'],
        details: [when, device, ip],
        callout: notYou("If you didn't do this, someone may have access to your email. Secure your email account first, then reset your password again."),
        button: reset,
      };
    case 'new_sign_in':
      return {
        ...base,
        subject: 'New sign-in to your account – SoftdigitIMS',
        title: 'New sign-in',
        preheader: `Your account was signed in to from ${describeDevice(ctx.userAgent, ctx.deviceName)}.`,
        paragraphs: ['Your SoftdigitIMS account was just signed in to from a device we have not seen recently.'],
        details: [when, device, ip, ['Signed in with', signInMethodLabel(extra.method)]],
        callout: notYou("If this was you, there is nothing to do. If it wasn't, reset your password now: that signs out every other device."),
        button: reset,
      };
    case 'account_locked':
      return {
        ...base,
        subject: 'Sign-in locked after failed attempts – SoftdigitIMS',
        title: 'Sign-in temporarily locked',
        preheader: 'Too many wrong passwords or codes were tried on your account.',
        paragraphs: ['Too many wrong passwords or codes were tried on your account, so signing in is locked for a while to keep it safe.'],
        details: [when, ['Locked until', extra.lockedUntil ? istTime(extra.lockedUntil) : null], device, ip],
        callout: notYou("If this wasn't you, someone may know your email address. Reset your password to be safe."),
        button: reset,
      };
    case 'sessions_revoked':
      return {
        ...base,
        subject: 'You were signed out on other devices – SoftdigitIMS',
        title: 'Signed out on other devices',
        preheader: 'Every other device signed in to your account was signed out.',
        paragraphs: ['Every other device signed in to your SoftdigitIMS account was signed out.'],
        details: [when, device, ip],
        callout: notYou("If you didn't do this, reset your password now."),
        button: reset,
      };
    case 'token_reuse':
      return {
        ...base,
        subject: 'We signed you out everywhere to protect your account – SoftdigitIMS',
        title: 'Signed out everywhere',
        preheader: 'An old sign-in was used again, so we signed out every device.',
        paragraphs: [
          'A sign-in that had already been replaced was used again. This can mean a copy of it was taken from one of your devices, so we signed out every device to be safe.',
          'Sign in again on the devices you use.',
        ],
        details: [when, ip],
        callout: notYou('If this keeps happening, reset your password and check the devices and browser extensions you use.'),
        button: reset,
      };
    case 'mfa_enabled':
      return {
        ...base,
        subject: 'Two-step sign-in turned on – SoftdigitIMS',
        title: 'Two-step sign-in is on',
        preheader: 'Signing in now also needs a code from your authenticator app.',
        paragraphs: ['Two-step sign-in is now on for your account: signing in also needs a code from your authenticator app. Keep your backup codes somewhere safe.'],
        details: [when, device, ip],
        callout: notYou("If you didn't do this, reset your password now and tell your administrator."),
      };
    // Control Center actions: say what SoftDigit support did, never why (no investigation details).
    case 'account_unlocked':
      return {
        ...base,
        subject: 'Your sign-in was unlocked – SoftdigitIMS',
        title: 'Sign-in unlocked',
        preheader: 'SoftdigitIMS support unlocked signing in to your account.',
        paragraphs: ['SoftdigitIMS support unlocked signing in to your account. You can sign in again now.'],
        details: [when],
        callout: notYou("If you didn't ask for this, reset your password now."),
        button: reset,
      };
    case 'mfa_reset':
      return {
        ...base,
        subject: 'Two-step sign-in was reset – SoftdigitIMS',
        title: 'Two-step sign-in was reset',
        preheader: 'Your authenticator and backup codes were removed. Set two-step sign-in up again when you next sign in.',
        paragraphs: [
          'SoftdigitIMS support removed the authenticator app and backup codes from your account, and signed you out everywhere.',
          'When you next sign in with your password, you will be asked to set up two-step sign-in again.',
        ],
        details: [when],
        callout: notYou("If you didn't ask for this, reset your password now and contact SoftdigitIMS support."),
        button: reset,
      };
    case 'signed_out_by_support':
      return {
        ...base,
        subject: 'You were signed out everywhere – SoftdigitIMS',
        title: 'Signed out everywhere',
        preheader: 'SoftdigitIMS support signed your account out on every device.',
        paragraphs: ['SoftdigitIMS support signed your account out on every device. Sign in again on the devices you use.'],
        details: [when],
        callout: notYou("If you didn't expect this, reset your password now."),
        button: reset,
      };
    case 'mfa_disabled':
      return {
        ...base,
        subject: 'Two-step sign-in turned off – SoftdigitIMS',
        title: 'Two-step sign-in is off',
        preheader: 'Your account now signs in with a password only.',
        paragraphs: ['Two-step sign-in was turned off for your account. Signing in now needs only your password.'],
        details: [when, device, ip],
        callout: notYou("If you didn't do this, reset your password now and turn two-step sign-in back on."),
        button: reset,
      };
    case 'mfa_method_changed':
      return {
        ...base,
        subject: 'A two-step sign-in method changed – SoftdigitIMS',
        title: 'Two-step method changed',
        preheader: extra.change ? `${extra.change}.` : 'A way to confirm your sign-ins was added or removed.',
        paragraphs: [`${extra.change ?? 'A way to confirm your sign-ins was added or removed'}. Two-step sign-in is still on, with the other way you have set up.`],
        details: [when, device, ip],
        callout: notYou("If you didn't do this, reset your password now and tell your administrator."),
        button: reset,
      };
    case 'backup_codes_regenerated':
      return {
        ...base,
        subject: 'New backup codes created – SoftdigitIMS',
        title: 'New backup codes',
        preheader: 'Your old backup codes no longer work.',
        paragraphs: ['New backup codes were created for your account. Your old backup codes no longer work.'],
        details: [when, device, ip],
        callout: notYou("If you didn't do this, reset your password now."),
        button: reset,
      };
    case 'backup_code_used':
      return {
        ...base,
        subject: 'A backup code was used to sign in – SoftdigitIMS',
        title: 'Backup code used',
        preheader: 'Someone signed in with one of your backup codes.',
        paragraphs: ['One of your backup codes was used to sign in. Each code works once.'],
        details: [when, device, ip, ['Codes left', extra.backupCodesLeft ?? null]],
        callout: notYou("If you didn't do this, reset your password now and create new backup codes."),
        button: reset,
      };
    case 'google_linked':
      return {
        ...base,
        subject: 'Google sign-in added to your account – SoftdigitIMS',
        title: 'Google sign-in added',
        preheader: 'You can now sign in to SoftdigitIMS with Google.',
        paragraphs: ['Your SoftdigitIMS account can now be signed in to with Google, as well as with your password.'],
        details: [when, device, ip],
        callout: notYou("If you didn't do this, reset your password now and tell your administrator."),
        button: reset,
      };
    case 'api_key_created':
      return {
        ...base,
        subject: 'A new API key was created – SoftdigitIMS',
        title: 'New API key',
        preheader: `API key "${extra.apiKeyName ?? ''}" was created by your account.`,
        paragraphs: ['A new API key was created by your account. Programs that hold it can reach your workspace data with the permissions it was given.'],
        details: [['Key name', extra.apiKeyName ?? null], when, device, ip],
        callout: notYou("If you didn't do this, delete the key in Settings › API access and reset your password."),
      };
    case 'email_changed':
      return {
        ...base,
        subject: 'Your sign-in email was changed – SoftdigitIMS',
        title: 'Sign-in email changed',
        preheader: `Your account now signs in with ${extra.newEmail ?? 'a new address'}.`,
        paragraphs: [
          extra.to && extra.to === extra.oldEmail
            ? `The email address for your SoftdigitIMS account was changed from this address to ${extra.newEmail}. Emails about your account now go there.`
            : `Your SoftdigitIMS account now signs in with this address${extra.oldEmail ? ` instead of ${extra.oldEmail}` : ''}.`,
        ],
        details: [when, ['New address', extra.newEmail ?? null], ['Old address', extra.oldEmail ?? null]],
        callout: notYou("If you didn't ask for this, contact your administrator or write to office@softdigitconsulting.com straight away."),
      };
  }
}

function signInMethodLabel(method?: string | null): string | null {
  switch (method) {
    case 'google':
      return 'Google';
    case 'password':
      return 'Password';
    case 'phone':
    case 'otp':
      return 'Phone number';
    case 'invite':
      return 'Invitation link';
    case 'mfa':
      return 'Password and authenticator code';
    default:
      return method ?? null;
  }
}
