/**
 * Headers that tell the API this is the phone app (mobile roadmap A1/P1). With them the
 * server gives the app its own session rules: the sign-in slides 60 days from each use
 * (at most 180 days), the workspace idle rule does not sign the phone out, one session per
 * phone, and a refresh only works from this phone. They also carry the build's version, which the
 * server uses to refuse builds that are too old. Sent on every request, refresh included.
 */
export const CLIENT_NAME = 'mobile-app';

/**
 * What this build can handle. 'onboarding': it shows the set-up screens (about you and plan, P6;
 * two-step set-up, P12), so the server gives a set-up-limited session instead of refusing it.
 * 'stocktake-reasons': approving a stock count sends a reason for every line that differs, so the server holds
 * this build to the same rule as the web app. (Sign-in ignores values it does not know; the count routes read
 * this header themselves.)
 * 'hr': it has the HR pages, so the server lists the notices of HR here and sends their pushes to this phone. Said by the
 * code and not read from the version, which an over-the-air update leaves as it was.
 * 'crm': the same for the CRM pages and the notices about leads, tasks and chats.
 */
export const CLIENT_CAPABILITIES: readonly string[] = ['onboarding', 'stocktake-reasons', 'hr', 'crm'];

export type ClientIdentity = {
  deviceId: string;
  deviceName?: string | null;
  capabilities?: readonly string[];
  /** "1.0.0+123". */
  appVersion?: string | null;
  platform?: 'android' | 'ios';
};

export function buildClientHeaders(identity: ClientIdentity): Record<string, string> {
  const headers: Record<string, string> = { 'X-Client': CLIENT_NAME, 'X-Device-Id': identity.deviceId };
  const name = identity.deviceName?.trim();
  // Encoded: header values must be plain ASCII, device names often are not.
  if (name) headers['X-Device-Name'] = encodeURIComponent(name.slice(0, 100));
  if (identity.capabilities?.length) headers['X-Client-Capabilities'] = identity.capabilities.join(',');
  if (identity.appVersion) headers['X-App-Version'] = identity.appVersion;
  if (identity.platform) headers['X-App-Platform'] = identity.platform;
  return headers;
}
