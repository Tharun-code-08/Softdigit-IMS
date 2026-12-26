-- HR: somebody can hold the salary of a person for a month. Alone in its migration, because a new enum value cannot be used in the
-- transaction that adds it.
--
-- Rollback: Postgres cannot drop an enum value, so it stays. But the server before this one cannot read a row that has it, so before
-- going back run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM hr_pay_inputs WHERE kind = 'HOLD';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'HOLD';
