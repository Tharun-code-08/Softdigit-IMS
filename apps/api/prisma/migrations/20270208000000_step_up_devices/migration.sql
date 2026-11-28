-- Mobile roadmap A10: step-up before sensitive actions in the phone app. A phone's signing key
-- (public half only) per person per phone, and two challenge purposes. Platform data:
-- step_up_devices is reachable only with system access, like trusted_app_devices.
-- Backup: none needed (a new table and two enum values).
-- Rollback:
--   DROP TABLE IF EXISTS step_up_devices;
--   (The STEP_UP and STEP_UP_EMAIL enum values stay: Postgres cannot drop enum values.)

-- AlterEnum
ALTER TYPE "AuthChallengePurpose" ADD VALUE IF NOT EXISTS 'STEP_UP';
ALTER TYPE "AuthChallengePurpose" ADD VALUE IF NOT EXISTS 'STEP_UP_EMAIL';

-- CreateTable
CREATE TABLE IF NOT EXISTS "step_up_devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device_id" VARCHAR(128) NOT NULL,
    "public_key" TEXT NOT NULL,
    "last_used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "step_up_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "step_up_devices_user_id_device_id_key" ON "step_up_devices"("user_id", "device_id");

-- AddForeignKey
ALTER TABLE "step_up_devices" ADD CONSTRAINT "step_up_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security: system access only.
ALTER TABLE "step_up_devices" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_step_up_devices_platform ON "step_up_devices"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "step_up_devices" FORCE ROW LEVEL SECURITY;
