-- Mobile roadmap A1: phone-app sessions. Both columns are null for existing sessions
-- (website, desktop, older phone apps), which keep today's rules. `sessions` has no RLS.
ALTER TABLE "sessions" ADD COLUMN "client" VARCHAR(16);
ALTER TABLE "sessions" ADD COLUMN "device_id" VARCHAR(128);

CREATE INDEX "sessions_user_id_device_id_idx" ON "sessions"("user_id", "device_id");
