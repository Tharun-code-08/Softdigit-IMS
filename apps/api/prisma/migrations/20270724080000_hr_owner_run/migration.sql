-- HR: a line of the history that only the Owner ever reads, also after the pay of the person is shown to others again. A column,
-- because the line about a deleted draft outlives its run. Every line that is there is for everybody who may read it. Idempotent.
--
-- Rollback: never below this server once a run is the Owner's (payroll_runs.owner_only), or once a line has the mark: the older
-- server would show both to others. To look:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   SELECT count(*) FROM hr_history WHERE owner_only;
-- Before that the older server runs on this schema. The column stays, and no line of the history is deleted.

ALTER TABLE "hr_history" ADD COLUMN IF NOT EXISTS "owner_only" BOOLEAN NOT NULL DEFAULT false;
