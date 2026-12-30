-- Payroll: paying salaries from the company's bank. New tables, and the state SENT for hr_payments (added by the migration before).
--
-- Down, once no payment is SENT:
--   DROP TABLE hr_bank_attempts; DROP TABLE hr_bank_releases; DROP TABLE hr_bank_connections; DROP TYPE "HrBankAttemptState";
--   and hr_payments_state_check and hr_payments_one_live_key as 20270724121000_hr_payments made them.

DO $$ BEGIN
  CREATE TYPE "HrBankAttemptState" AS ENUM ('QUEUED', 'SENDING', 'AT_BANK', 'AWAITING_APPROVAL', 'PAID', 'REJECTED', 'RETURNED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "hr_bank_connections" (
    "company_id" UUID NOT NULL,
    "bank" VARCHAR(20) NOT NULL,
    "is_on" BOOLEAN NOT NULL DEFAULT true,
    "sealed" TEXT NOT NULL,
    "account_ending" VARCHAR(4) NOT NULL,
    "ifsc" VARCHAR(11) NOT NULL,
    "monthly_limit" DECIMAL(14,2) NOT NULL,
    "tested_at" TIMESTAMPTZ(6),
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_bank_connections_pkey" PRIMARY KEY ("company_id"),
    CONSTRAINT "hr_bank_connections_limit_check" CHECK ("monthly_limit" > 0)
);

CREATE TABLE IF NOT EXISTS "hr_bank_releases" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "bank" VARCHAR(20) NOT NULL,
    "released_by_id" UUID NOT NULL,
    "released_at" TIMESTAMPTZ(6) NOT NULL,
    "people" INTEGER NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    CONSTRAINT "hr_bank_releases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "hr_bank_attempts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "reference" VARCHAR(20) NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "state" "HrBankAttemptState" NOT NULL DEFAULT 'QUEUED',
    "entry_id" VARCHAR(100),
    "bank_ref" VARCHAR(100),
    "code" VARCHAR(40),
    "message" VARCHAR(500),
    "books_account_id" UUID,
    "unpaid_in_books" BOOLEAN NOT NULL DEFAULT false,
    "queued_at" TIMESTAMPTZ(6) NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "answered_at" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "next_check_at" TIMESTAMPTZ(6),
    "resent_at" TIMESTAMPTZ(6),
    "by_hand" BOOLEAN NOT NULL DEFAULT false,
    "stale_told_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_bank_attempts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "hr_bank_releases_company_id_released_at_idx" ON "hr_bank_releases"("company_id", "released_at");
CREATE INDEX IF NOT EXISTS "hr_bank_attempts_next_check_at_idx" ON "hr_bank_attempts"("next_check_at");
CREATE INDEX IF NOT EXISTS "hr_bank_attempts_company_id_payment_id_idx" ON "hr_bank_attempts"("company_id", "payment_id");
CREATE INDEX IF NOT EXISTS "hr_bank_attempts_release_id_idx" ON "hr_bank_attempts"("release_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payments.
DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_bank_connections', 'hr_bank_releases', 'hr_bank_attempts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

DO $$ BEGIN
  ALTER TABLE "hr_bank_connections"
    ADD CONSTRAINT "hr_bank_connections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "hr_bank_releases"
    ADD CONSTRAINT "hr_bank_releases_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "hr_bank_attempts"
    ADD CONSTRAINT "hr_bank_attempts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_bank_attempts_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "hr_bank_releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A payment that is SENT has the account that the money goes to and nothing else: no way, day or reference until the bank says so.
ALTER TABLE "hr_payments" DROP CONSTRAINT IF EXISTS "hr_payments_state_check";
ALTER TABLE "hr_payments" ADD CONSTRAINT "hr_payments_state_check" CHECK (
    CASE "state"
        WHEN 'OPEN' THEN num_nonnulls("how", "paid_on", "reference", "undone_on", "reason") = 0 AND ("file_id" IS NULL) = ("bank_account_id" IS NULL)
        WHEN 'HELD' THEN num_nonnulls("how", "paid_on", "reference", "undone_on", "file_id", "bank_account_id") = 0 AND "reason" IS NOT NULL
        WHEN 'SENT' THEN num_nonnulls("how", "paid_on", "reference", "undone_on", "reason", "file_id") = 0 AND "bank_account_id" IS NOT NULL
        ELSE "how" IS NOT NULL AND "paid_on" IS NOT NULL AND ("reference" IS NOT NULL OR "how" = 'CASH')
            AND ("how" IN ('BANK', 'UPI')) = ("bank_account_id" IS NOT NULL) AND ("file_id" IS NULL OR "how" = 'BANK')
            AND CASE WHEN "state" = 'PAID' THEN num_nonnulls("undone_on", "reason") = 0
                ELSE "undone_on" IS NOT NULL AND "undone_on" >= "paid_on" AND "reason" IS NOT NULL
            END
    END
);

DROP INDEX IF EXISTS "hr_payments_one_live_key";
CREATE UNIQUE INDEX IF NOT EXISTS "hr_payments_one_live_key" ON "hr_payments"("run_id", "employee_id") WHERE "state" IN ('OPEN', 'HELD', 'PAID', 'SENT');
