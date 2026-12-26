-- HR: the entry in the books of a paid due. books_account_id: the bank or cash account that the money left. books_amounts: what the entry
-- cleared, as [{ "line": "PF", "shopId": "...", "amount": "..." }], so that the next payment knows what is left at each shop. Both are
-- there exactly when the payment made an entry. Row security of the table is as it was. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema. It neither makes nor reverses an entry of a paid due, so never go back below
-- this one while this is above 0:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   SELECT count(*) FROM hr_due_payments WHERE books_account_id IS NOT NULL;
-- To undo the schema before that: ALTER TABLE hr_due_payments DROP COLUMN books_account_id, DROP COLUMN books_amounts;

ALTER TABLE "hr_due_payments" ADD COLUMN IF NOT EXISTS "books_account_id" UUID, ADD COLUMN IF NOT EXISTS "books_amounts" JSONB;
ALTER TABLE "hr_due_payments" DROP CONSTRAINT IF EXISTS "hr_due_payments_books_check";
ALTER TABLE "hr_due_payments" ADD CONSTRAINT "hr_due_payments_books_check" CHECK (("books_account_id" IS NULL) = ("books_amounts" IS NULL));
CREATE INDEX IF NOT EXISTS "hr_due_payments_books_account_id_idx" ON "hr_due_payments"("books_account_id");
-- NO ACTION: an account that an entry stands on stays.
DO $$ BEGIN
  ALTER TABLE "hr_due_payments" ADD CONSTRAINT "hr_due_payments_books_account_id_fkey" FOREIGN KEY ("books_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
