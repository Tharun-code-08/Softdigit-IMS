-- Mobile roadmap A5: phones the account remembers (a number sign-in from any other phone needs a
-- code sent to the account's email), and the emailed code itself on auth_challenges. Platform
-- data: trusted_app_devices is reachable only with system access, like phone_verifications.
-- Backup: none needed (a new table, two nullable columns and an enum value).
-- Rollback:
--   DROP TABLE IF EXISTS trusted_app_devices;
--   ALTER TABLE auth_challenges DROP COLUMN IF EXISTS code_hash, DROP COLUMN IF EXISTS device_id;
--   (The PHONE_SIGN_IN_EMAIL enum value stays: Postgres cannot drop enum values.)

-- AlterEnum
ALTER TYPE "AuthChallengePurpose" ADD VALUE IF NOT EXISTS 'PHONE_SIGN_IN_EMAIL';

-- AlterTable
ALTER TABLE "auth_challenges" ADD COLUMN IF NOT EXISTS "code_hash" TEXT,
ADD COLUMN IF NOT EXISTS "device_id" VARCHAR(128);

-- CreateTable
CREATE TABLE IF NOT EXISTS "trusted_app_devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "device_id" VARCHAR(128) NOT NULL,
    "device_name" TEXT,
    "last_used_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trusted_app_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "trusted_app_devices_token_hash_key" ON "trusted_app_devices"("token_hash");
CREATE INDEX IF NOT EXISTS "trusted_app_devices_user_id_device_id_idx" ON "trusted_app_devices"("user_id", "device_id");

-- AddForeignKey
ALTER TABLE "trusted_app_devices" ADD CONSTRAINT "trusted_app_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security: system access only.
ALTER TABLE "trusted_app_devices" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_trusted_app_devices_platform ON "trusted_app_devices"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "trusted_app_devices" FORCE ROW LEVEL SECURITY;
