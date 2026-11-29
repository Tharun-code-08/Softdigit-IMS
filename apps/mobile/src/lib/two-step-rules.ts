/**
 * Two-step set-up rules (mobile roadmap P12), with no React Native imports so they run in Node
 * tests. The server makes the key and checks every code; these keep the screens honest.
 */

/** Free authenticator apps named when none is installed. */
export const AUTHENTICATOR_APPS = 'Google Authenticator or Microsoft Authenticator';

/** Only the server's own otpauth:// link is opened. */
export function isAuthenticatorLink(url: string | null | undefined): boolean {
  return typeof url === 'string' && /^otpauth:\/\/totp\//i.test(url);
}

export function isSixDigits(code: string): boolean {
  return /^\d{6}$/.test(code);
}

/** "ABCD EFGH IJKL …": the key in groups of four, easier to type into an app. */
export function groupedKey(key: string): string {
  return key.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

/** What the share sheet sends, so the person can keep their backup codes somewhere safe. */
export function backupCodesText(codes: string[], email: string): string {
  return [`SoftdigitIMS backup codes for ${email}`, 'Each code works once, when you cannot use your authenticator app.', '', ...codes].join('\n');
}

/** Continuing past the backup codes needs them saved (approved: the "I've saved them" tick). */
export function canContinueFromCodes(codes: string[], saved: boolean): boolean {
  return codes.length > 0 && saved;
}

/** "Turn off" only for roles that may: the server refuses the others anyway. */
export function canTurnOff(security: { mfaEnabled: boolean; mfaRequired: boolean } | null): boolean {
  return Boolean(security?.mfaEnabled) && !security?.mfaRequired;
}

export type TwoStepMode = 'setup' | 'backup' | 'off';
export function twoStepMode(raw: string | string[] | undefined): TwoStepMode {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v === 'backup' || v === 'off' ? v : 'setup';
}
