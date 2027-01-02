-- The sign-in that comes back by itself on a new phone: the public half of the key that Google Play services carries over, and
-- on a sign-in that came back, the one it was carried over from. Platform data: restore_keys is reachable only with system
-- access, like step_up_devices.
-- Additive. Older code does not know which sign-ins came back, so before going back to it empty MOBILE_APP_CERTS and end them:
--   UPDATE "sessions" SET "revoked_at" = now() WHERE "restored_from_id" IS NOT NULL AND "revoked_at" IS NULL;
-- Rollback:
--   DROP TABLE IF EXISTS "restore_keys";
--   ALTER TABLE "sessions" DROP COLUMN "restored_from_id";

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "restored_from_id" UUID;

-- CreateTable
CREATE TABLE "restore_keys" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "credential_id" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "last_used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "restore_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "restore_keys_credential_id_key" ON "restore_keys"("credential_id");

-- CreateIndex
CREATE INDEX "restore_keys_session_id_idx" ON "restore_keys"("session_id");

-- AddForeignKey
ALTER TABLE "restore_keys" ADD CONSTRAINT "restore_keys_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security: system access only.
ALTER TABLE "restore_keys" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_restore_keys_platform ON "restore_keys"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "restore_keys" FORCE ROW LEVEL SECURITY;
