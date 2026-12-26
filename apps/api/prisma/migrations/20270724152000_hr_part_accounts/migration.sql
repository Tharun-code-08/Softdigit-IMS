-- HR: the account in the books where a pay part goes. Empty: that of all salaries, or of all other deductions. Writes no rows. Idempotent.
-- Rollback: see 20270724150000_hr_run_books.

ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "account_id" UUID;
CREATE INDEX IF NOT EXISTS "salary_components_account_id_idx" ON "salary_components"("account_id");
DO $$ BEGIN
  ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
