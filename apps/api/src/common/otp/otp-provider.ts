import type { PhoneVerificationPurpose } from '@prisma/client';

/**
 * One way of delivering and checking phone codes. A provider either generates the
 * code itself and returns its hash (we verify locally), or keeps the code on its side
 * and returns a reference (it verifies, e.g. Twilio Verify). Rate limits, cooldowns,
 * phone normalisation and eligibility stay in OtpService, whichever provider runs.
 */
export interface OtpProvider {
  readonly name: string;
  send(phoneE164: string, purpose: PhoneVerificationPurpose): Promise<{ codeHash?: string; providerRef?: string }>;
  verify(challenge: { phoneE164: string; codeHash: string | null; providerRef: string | null }, code: string): Promise<boolean>;
}

export const OTP_PROVIDERS = ['dummy', 'aws-sms'] as const;
export type OtpProviderName = (typeof OTP_PROVIDERS)[number];
