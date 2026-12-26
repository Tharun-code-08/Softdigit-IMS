-- HR: who was paid from a run of the new payroll, and the bank files that were made for it. Nothing here moves money: people record what
-- their bank did. Writes no rows. Idempotent.
--
-- Rollback: never below this server once a payment is PAID or CAME_BACK, or once a file was made: the one before it lets such a run go
-- back to draft and knows of no payment, so people could be paid twice. Before that, send every approved run of the new payroll back
-- to draft. To undo the schema:
--   DROP TABLE hr_payments; DROP TABLE hr_payment_files; DROP TYPE "HrPaymentState"; DROP TYPE "HrPaymentHow";

DO $$ BEGIN CREATE TYPE "HrPaymentState" AS ENUM ('OPEN', 'HELD', 'PAID', 'CAME_BACK', 'MISTAKE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPaymentHow" AS ENUM ('BANK', 'UPI', 'CHEQUE', 'CASH'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The file itself is not kept, only its checksum. no: counted for each run, apart for the files with people whose pay is hidden.
CREATE TABLE IF NOT EXISTS "hr_payment_files" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "owner_only" BOOLEAN NOT NULL,
    "no" INTEGER NOT NULL,
    "layout" VARCHAR(40) NOT NULL,
    "format" VARCHAR(4) NOT NULL,
    "employee_ids" UUID[] NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "made_by_id" UUID NOT NULL,
    "made_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_payment_files_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_payment_files_content_check" CHECK ("no" >= 1 AND "total" > 0 AND cardinality("employee_ids") > 0 AND "format" IN ('xlsx', 'csv'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_payment_files_run_id_owner_only_no_key" ON "hr_payment_files"("run_id", "owner_only", "no");
CREATE INDEX IF NOT EXISTS "hr_payment_files_company_id_idx" ON "hr_payment_files"("company_id");

-- What one person gets from one run. file_id: the file that the line stands in, or was paid by. bank_account_id: the account of the
-- person that was used.
CREATE TABLE IF NOT EXISTS "hr_payments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "state" "HrPaymentState" NOT NULL DEFAULT 'OPEN',
    "how" "HrPaymentHow",
    "paid_on" DATE,
    "reference" VARCHAR(100),
    "bank_account_id" UUID,
    "file_id" UUID,
    "undone_on" DATE,
    "reason" VARCHAR(500),
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_payments_amount_check" CHECK ("amount" > 0),
    -- Each side is never NULL, because a check that gives NULL lets the row in.
    CONSTRAINT "hr_payments_state_check" CHECK (
        CASE "state"
            WHEN 'OPEN' THEN num_nonnulls("how", "paid_on", "reference", "undone_on", "reason") = 0 AND ("file_id" IS NULL) = ("bank_account_id" IS NULL)
            WHEN 'HELD' THEN num_nonnulls("how", "paid_on", "reference", "undone_on", "file_id", "bank_account_id") = 0 AND "reason" IS NOT NULL
            ELSE "how" IS NOT NULL AND "paid_on" IS NOT NULL AND ("reference" IS NOT NULL OR "how" = 'CASH')
                AND ("how" IN ('BANK', 'UPI')) = ("bank_account_id" IS NOT NULL) AND ("file_id" IS NULL OR "how" = 'BANK')
                AND CASE WHEN "state" = 'PAID' THEN num_nonnulls("undone_on", "reason") = 0
                    ELSE "undone_on" IS NOT NULL AND "undone_on" >= "paid_on" AND "reason" IS NOT NULL
                END
        END
    )
);
-- Nobody has two payments of one run that are still to be made or were made. One that came back or was a mistake makes room for another.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_payments_one_live_key" ON "hr_payments"("run_id", "employee_id") WHERE "state" IN ('OPEN', 'HELD', 'PAID');
CREATE INDEX IF NOT EXISTS "hr_payments_run_id_idx" ON "hr_payments"("run_id");
CREATE INDEX IF NOT EXISTS "hr_payments_company_id_idx" ON "hr_payments"("company_id");
CREATE INDEX IF NOT EXISTS "hr_payments_employee_id_idx" ON "hr_payments"("employee_id");
CREATE INDEX IF NOT EXISTS "hr_payments_bank_account_id_idx" ON "hr_payments"("bank_account_id");
CREATE INDEX IF NOT EXISTS "hr_payments_file_id_idx" ON "hr_payments"("file_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_payment_files', 'hr_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Last, so that changes to these tables wait as short as possible. A run for which a file was made stays, because the file can still be
-- uploaded, and the next one must not get its number. So do a person, an account and a file with a payment: NO ACTION,
-- because all that belongs to a company that is deleted goes together.
DO $$ BEGIN
  ALTER TABLE "hr_payment_files"
    ADD CONSTRAINT "hr_payment_files_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_payment_files_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "hr_payments"
    ADD CONSTRAINT "hr_payments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_payments_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_payments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_payments_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "hr_bank_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_payments_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "hr_payment_files"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
