-- HR: the run that left something over goes with what is owed. Alone, because whoever hides somebody's pay uses the runs before the
-- people, and the key to the people is made in 20270724051000. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it:
--   ALTER TABLE hr_owed DROP CONSTRAINT hr_owed_run_id_fkey;

DO $$ BEGIN
  ALTER TABLE "hr_owed" ADD CONSTRAINT "hr_owed_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
