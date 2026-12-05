-- Control Center release 5: access tokens issued before this time are refused (platform "end all sessions" and MFA reset).
ALTER TABLE "users" ADD COLUMN "sessions_revoked_at" TIMESTAMPTZ(6);

-- Rollback (deploy the previous build first; it ignores the column):
--   ALTER TABLE "users" DROP COLUMN "sessions_revoked_at";
