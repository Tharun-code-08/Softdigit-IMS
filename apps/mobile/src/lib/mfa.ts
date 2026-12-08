/**
 * Two-step (MFA) sign-in helpers with no React Native imports, so they can be
 * unit-tested in plain Node.
 */

/** Returned by /auth/mobile/login instead of tokens when the account has two-step verification on. */
export type MfaChallenge = {
  challengeToken: string;
  email?: string;
  availableMethods?: string[];
  attemptsRemaining?: number;
  expiresAt?: string;
  /** `sms`: a code was sent to the mobile (`phone`, masked); otherwise the authenticator app. */
  method?: 'sms' | 'totp';
  phone?: string;
  codeSent?: boolean;
  channel?: 'sms' | 'whatsapp' | null;
  sendError?: string | null;
};

export function extractMfaChallenge(payload: unknown): MfaChallenge | null {
  const envelope = payload as ({ data?: Record<string, unknown> } & Record<string, unknown>) | null | undefined;
  const data = (envelope?.data ?? envelope) as Record<string, unknown> | null | undefined;
  if (!data || data.mfaRequired !== true || typeof data.challengeToken !== 'string' || !data.challengeToken) return null;
  return {
    challengeToken: data.challengeToken,
    email: typeof data.email === 'string' ? data.email : undefined,
    availableMethods: Array.isArray(data.availableMethods) ? (data.availableMethods as string[]) : undefined,
    attemptsRemaining: typeof data.attemptsRemaining === 'number' ? data.attemptsRemaining : undefined,
    expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : undefined,
    method: data.method === 'sms' ? 'sms' : data.method === 'totp' ? 'totp' : undefined,
    phone: typeof data.phone === 'string' ? data.phone : undefined,
    codeSent: typeof data.codeSent === 'boolean' ? data.codeSent : undefined,
    channel: data.channel === 'sms' || data.channel === 'whatsapp' ? data.channel : undefined,
    sendError: typeof data.sendError === 'string' ? data.sendError : undefined,
  };
}

export type MfaFactor = { code: string } | { backupCode: string };

/**
 * Turn what the user typed into the verify request body, or explain what is wrong.
 * Authenticator codes are exactly 6 digits (spaces allowed while typing);
 * backup codes are sent as typed, trimmed and upper-cased (e.g. ABCD-EFGH).
 */
export function parseMfaFactor(input: string, useBackupCode: boolean): { factor: MfaFactor } | { error: string } {
  if (useBackupCode) {
    const backupCode = input.trim().toUpperCase();
    if (!backupCode) return { error: 'Enter one of your backup codes.' };
    return { factor: { backupCode } };
  }
  const code = input.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return { error: 'Enter the 6-digit code.' };
  return { factor: { code } };
}

/** True once the challenge's expiry time has passed (so the user must enter the password again). */
export function isChallengeExpired(challenge: MfaChallenge, now: Date = new Date()): boolean {
  if (!challenge.expiresAt) return false;
  const expires = Date.parse(challenge.expiresAt);
  return Number.isFinite(expires) && expires <= now.getTime();
}
