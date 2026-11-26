-- Mobile roadmap A6: creating an account in the phone app. Email first (a code to the mailbox),
-- then the number (a SIGN_UP text-message code, sent only after the email is proved); the user
-- row is created only after both. Progress lives in signup_verifications, which gains who asked
-- (for the send limits) and when the email code was proved.
-- Backup: none needed (an enum value, nullable columns and indexes).
-- Rollback:
--   DROP INDEX IF EXISTS signup_verifications_device_id_created_at_idx, signup_verifications_ip_created_at_idx;
--   ALTER TABLE signup_verifications DROP COLUMN IF EXISTS device_id, DROP COLUMN IF EXISTS ip,
--     DROP COLUMN IF EXISTS email_verified_at;
--   (The SIGN_UP enum value stays: Postgres cannot drop enum values.)

-- AlterEnum
ALTER TYPE "PhoneVerificationPurpose" ADD VALUE IF NOT EXISTS 'SIGN_UP';

-- AlterTable
ALTER TABLE "signup_verifications" ADD COLUMN IF NOT EXISTS "device_id" VARCHAR(128),
ADD COLUMN IF NOT EXISTS "ip" VARCHAR(64),
ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMPTZ(6);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signup_verifications_device_id_created_at_idx" ON "signup_verifications"("device_id", "created_at");
CREATE INDEX IF NOT EXISTS "signup_verifications_ip_created_at_idx" ON "signup_verifications"("ip", "created_at");
