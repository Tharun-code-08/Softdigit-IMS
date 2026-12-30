-- HR: one more mark of a check-in, for somebody who has no registered face. Alone in its migration, because a new enum value
-- cannot be used in the transaction that adds it.
--
-- Rollback: Postgres cannot drop an enum value, so the value stays; older code never writes it. But it cannot read a row that
-- has it, so right after the older code is back, run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   UPDATE "hr_punches" SET "marks" = array_remove("marks", 'FACE_NOT_REGISTERED') WHERE "marks" && ARRAY['FACE_NOT_REGISTERED']::"HrPunchMark"[];
ALTER TYPE "HrPunchMark" ADD VALUE IF NOT EXISTS 'FACE_NOT_REGISTERED';
