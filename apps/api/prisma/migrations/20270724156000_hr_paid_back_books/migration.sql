-- HR: the bank or cash account in the books that money came back to outside payroll. There exactly when it made an entry. Writes no rows. Idempotent.
-- Rollback: see 20270724150000_hr_run_books.

ALTER TABLE "hr_owed_payments" ADD COLUMN IF NOT EXISTS "books_account_id" UUID;
CREATE INDEX IF NOT EXISTS "hr_owed_payments_books_account_id_idx" ON "hr_owed_payments"("books_account_id");
DO $$ BEGIN
  ALTER TABLE "hr_owed_payments" ADD CONSTRAINT "hr_owed_payments_books_account_id_fkey" FOREIGN KEY ("books_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
