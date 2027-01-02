/**
 * The certificates the phone app is signed with (MOBILE_APP_CERTS): SHA-256 fingerprints as Play Console shows them
 * (AA:BB:...:FF), separated by commas. Android names the app in a signed answer by its certificate, so these say which
 * builds may bring a sign-in back on a new phone (modules/auth/restore-key.service.ts). Empty: that is off.
 */
const FINGERPRINT = '[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){31}';
export const APP_CERTIFICATES = new RegExp(`^${FINGERPRINT}(?:\\s*,\\s*${FINGERPRINT})*$`);

/** The names Android gives to apps signed with these certificates. Nothing that is no fingerprint counts. */
export function appOrigins(raw: string | undefined = process.env.MOBILE_APP_CERTS): string[] {
  const certificates = raw?.trim() ?? '';
  if (!APP_CERTIFICATES.test(certificates)) return [];
  return certificates.split(',').map((one) => `android:apk-key-hash:${Buffer.from(one.replace(/[^0-9A-Fa-f]/g, ''), 'hex').toString('base64url')}`);
}
