-- Mobile roadmap A3: a verified mobile number on the account, and single-use phone codes for
-- signing in to the phone app (SIGN_IN) and adding a number (LINK). One account per number
-- (unique). Numbers already proved by SMS for a free trial are copied onto their accounts.
-- Backup: none needed (new nullable columns, indexes and enum values; the backfill only fills
-- the new users.phone_e164 column).
-- Rollback:
--   DROP INDEX IF EXISTS phone_verifications_ticket_hash_key, phone_verifications_device_id_sent_at_idx,
--     phone_verifications_ip_sent_at_idx, phone_verifications_sent_at_idx, users_phone_e164_key;
--   ALTER TABLE phone_verifications DROP COLUMN IF EXISTS ticket_hash, DROP COLUMN IF EXISTS consumed_at,
--     DROP COLUMN IF EXISTS device_id, DROP COLUMN IF EXISTS ip;
--   ALTER TABLE users DROP COLUMN IF EXISTS phone_e164, DROP COLUMN IF EXISTS phone_verified_at;
--   (The SIGN_IN and LINK enum values stay: Postgres cannot drop enum values.)

-- AlterEnum
ALTER TYPE "PhoneVerificationPurpose" ADD VALUE IF NOT EXISTS 'SIGN_IN';
ALTER TYPE "PhoneVerificationPurpose" ADD VALUE IF NOT EXISTS 'LINK';

-- AlterTable
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phone_e164" VARCHAR(20),
ADD COLUMN IF NOT EXISTS "phone_verified_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "phone_verifications" ADD COLUMN IF NOT EXISTS "ticket_hash" TEXT,
ADD COLUMN IF NOT EXISTS "consumed_at" TIMESTAMPTZ(6),
ADD COLUMN IF NOT EXISTS "device_id" VARCHAR(128),
ADD COLUMN IF NOT EXISTS "ip" VARCHAR(64);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "users_phone_e164_key" ON "users"("phone_e164");
CREATE UNIQUE INDEX IF NOT EXISTS "phone_verifications_ticket_hash_key" ON "phone_verifications"("ticket_hash");
CREATE INDEX IF NOT EXISTS "phone_verifications_device_id_sent_at_idx" ON "phone_verifications"("device_id", "sent_at");
CREATE INDEX IF NOT EXISTS "phone_verifications_ip_sent_at_idx" ON "phone_verifications"("ip", "sent_at");
CREATE INDEX IF NOT EXISTS "phone_verifications_sent_at_idx" ON "phone_verifications"("sent_at");

-- Backfill: a number verified for the free trial becomes the account's number (trial_claims has
-- one row per user and per phone, so no two accounts can receive the same number).
SELECT set_config('app.allow_unscoped_access', 'true', false);
UPDATE "users" u
SET "phone_e164" = tc."phone_e164", "phone_verified_at" = tc."claimed_at"
FROM "trial_claims" tc
WHERE tc."user_id" = u."id" AND tc."phone_e164" IS NOT NULL AND u."phone_e164" IS NULL;
SELECT set_config('app.allow_unscoped_access', '', false);
