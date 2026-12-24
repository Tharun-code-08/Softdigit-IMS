-- Since when only the Owner sees somebody's pay. A date and not a yes: totals of runs from before it could give the
-- salary away, so others no longer see those in the history. Idempotent.
--
-- Rollback: ALTER TABLE employees DROP COLUMN pay_hidden_at;
-- An older server ignores the date and shows the pay again. After going forward again, once per database:
--   UPDATE employees SET pay_hidden_at = now() WHERE pay_hidden_at IS NOT NULL;

ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "pay_hidden_at" TIMESTAMPTZ(6);
