-- HR: why somebody is free from professional tax, empty when they are not. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, only when nobody is free from the tax, because the reason
-- stands nowhere else but in the history:
--   ALTER TABLE hr_person_statutory DROP COLUMN pt_free_reason;

ALTER TABLE "hr_person_statutory" ADD COLUMN IF NOT EXISTS "pt_free_reason" VARCHAR(500);
