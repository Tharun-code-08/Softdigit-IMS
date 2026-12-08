-- Two-step sign-in by a code sent to the verified mobile number.
ALTER TYPE "MfaMethod" ADD VALUE IF NOT EXISTS 'SMS';
ALTER TYPE "PhoneVerificationPurpose" ADD VALUE IF NOT EXISTS 'MFA';
