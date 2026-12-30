-- HR: two more marks of a check-in, for the comparison of its photo with the registered face. Alone in its migration, because
-- a new enum value cannot be used in the transaction that adds it.
--
-- Rollback: Postgres cannot drop an enum value, so the values stay; older code never writes them. But it cannot read a row
-- that has one, so right after the older code is back, run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   UPDATE "hr_punches" SET "marks" = array_remove(array_remove("marks", 'FACE_DIFFERENT'), 'FACE_NOT_CHECKED') WHERE "marks" && ARRAY['FACE_DIFFERENT', 'FACE_NOT_CHECKED']::"HrPunchMark"[];
ALTER TYPE "HrPunchMark" ADD VALUE IF NOT EXISTS 'FACE_DIFFERENT';
ALTER TYPE "HrPunchMark" ADD VALUE IF NOT EXISTS 'FACE_NOT_CHECKED';
