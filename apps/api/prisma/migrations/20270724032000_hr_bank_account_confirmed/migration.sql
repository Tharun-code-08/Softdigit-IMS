-- HR: the Owner who said yes to a bank account or a UPI ID, empty when nobody had to. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it:
--   ALTER TABLE hr_bank_accounts DROP COLUMN confirmed_by_id;

ALTER TABLE "hr_bank_accounts" ADD COLUMN IF NOT EXISTS "confirmed_by_id" UUID;
