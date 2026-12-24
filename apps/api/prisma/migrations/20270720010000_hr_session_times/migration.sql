-- HR pages lock after 30 minutes without use, and ask for a code again before some steps. Both times belong to one
-- sign-in. Empty means locked, so a sign-in from before this change types a code once. Idempotent.
--
-- Rollback: ALTER TABLE sessions DROP COLUMN hr_used_at, DROP COLUMN hr_code_at;

ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "hr_used_at" TIMESTAMPTZ(6);
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "hr_code_at" TIMESTAMPTZ(6);
