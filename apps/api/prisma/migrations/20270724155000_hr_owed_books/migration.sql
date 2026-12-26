-- HR: the bank or cash account in the books that an advance left. There exactly when giving it made an entry. Writes no rows. Idempotent.
-- Rollback: see 20270724150000_hr_run_books.

ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "books_account_id" UUID;
CREATE INDEX IF NOT EXISTS "hr_owed_books_account_id_idx" ON "hr_owed"("books_account_id");
DO $$ BEGIN
  ALTER TABLE "hr_owed" ADD CONSTRAINT "hr_owed_books_account_id_fkey" FOREIGN KEY ("books_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
