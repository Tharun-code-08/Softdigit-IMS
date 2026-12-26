-- HR: which approved returns a file of arrears was made from. Until now the time of a click decided it. Empty for a file of the
-- month, and for files from before. Idempotent.
--
-- Rollback: the server before this one runs on this schema and leaves the column empty. To undo it:
-- ALTER TABLE hr_due_files DROP COLUMN stands_on;
ALTER TABLE "hr_due_files" ADD COLUMN IF NOT EXISTS "stands_on" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
