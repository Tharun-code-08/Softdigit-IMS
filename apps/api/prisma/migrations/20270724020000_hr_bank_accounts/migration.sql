-- HR: the bank account and the UPI ID of each employee by date. Changes to employees and companies wait only while the keys
-- at the end are added. Idempotent.
--
-- Rollback: DROP TABLE hr_bank_accounts; DROP TYPE "HrAccountWay";
-- An older server runs on this schema and writes only the record; this one takes that over when it runs again. Before going
-- back look at accounts that have not started (NOT applied): an older server never brings them into the record, and this one
-- does when it comes back, also over an account typed in between. While an older server runs, remove no vault key: it neither
-- seals the numbers in this table again nor counts them.

DO $$ BEGIN CREATE TYPE "HrAccountWay" AS ENUM ('BANK', 'UPI'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Each way has lines of its own. A line holds from its first day, or without one from any day, until the next line. One
-- without anything says that there is none from its day. The number is sealed as in employee_secrets, so it is copied
-- without being opened.
CREATE TABLE IF NOT EXISTS "hr_bank_accounts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "way" "HrAccountWay" NOT NULL,
    "valid_from" DATE,
    "holder" TEXT,
    "ifsc" TEXT,
    "hint" VARCHAR(4),
    "kek_id" VARCHAR(32),
    "wrapped_key" TEXT,
    "ciphertext" TEXT,
    "upi_id" TEXT,
    "applied" BOOLEAN NOT NULL,
    "entered_by_id" UUID,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_bank_accounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_bank_accounts_way_check" CHECK (
        CASE "way"
            WHEN 'BANK' THEN "upi_id" IS NULL
            ELSE num_nonnulls("holder", "ifsc", "ciphertext") = 0
        END
    ),
    CONSTRAINT "hr_bank_accounts_number_check" CHECK (num_nonnulls("hint", "kek_id", "wrapped_key", "ciphertext") IN (0, 4))
);

CREATE INDEX IF NOT EXISTS "hr_bank_accounts_employee_id_way_valid_from_idx" ON "hr_bank_accounts"("employee_id", "way", "valid_from");
CREATE INDEX IF NOT EXISTS "hr_bank_accounts_company_id_idx" ON "hr_bank_accounts"("company_id");
CREATE INDEX IF NOT EXISTS "hr_bank_accounts_kek_id_idx" ON "hr_bank_accounts"("kek_id");

-- Tenant isolation (fail closed, company scoped), as for hr_job_lines.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_bank_accounts ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_bank_accounts_company ON hr_bank_accounts;
  EXECUTE format('CREATE POLICY rls_hr_bank_accounts_company ON hr_bank_accounts USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_bank_accounts FORCE ROW LEVEL SECURITY;
END $$;

-- Everybody there is starts with what their record says. A number that still stands in the plain column is sealed by the
-- server first. What an older server saves during the release, the new one takes in when it starts.
SELECT set_config('app.allow_unscoped_access', 'true', false);

INSERT INTO "hr_bank_accounts" ("id", "company_id", "employee_id", "way", "holder", "ifsc", "hint", "kek_id", "wrapped_key", "ciphertext", "applied", "entered_at")
SELECT gen_random_uuid(), e."company_id", e."id", 'BANK', NULLIF(e."bank_account_name", ''), NULLIF(e."bank_ifsc", ''), s."hint", s."kek_id", s."wrapped_key", s."ciphertext", true, now()
FROM "employees" e
LEFT JOIN "employee_secrets" s ON s."employee_id" = e."id" AND s."kind" = 'BANK_ACCOUNT'
WHERE (s."id" IS NOT NULL OR NULLIF(e."bank_account_name", '') IS NOT NULL OR NULLIF(e."bank_ifsc", '') IS NOT NULL)
  AND NULLIF(e."bank_account_number", '') IS NULL
  AND NOT EXISTS (SELECT 1 FROM "hr_bank_accounts" a WHERE a."employee_id" = e."id" AND a."way" = 'BANK');

INSERT INTO "hr_bank_accounts" ("id", "company_id", "employee_id", "way", "upi_id", "applied", "entered_at")
SELECT gen_random_uuid(), e."company_id", e."id", 'UPI', e."upi_id", true, now()
FROM "employees" e
WHERE NULLIF(e."upi_id", '') IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "hr_bank_accounts" a WHERE a."employee_id" = e."id" AND a."way" = 'UPI');

-- The keys come last. In the table from the start they would stop changes to employees and companies, and each line above
-- would wait for whoever is changing its employee or company in that moment, and they for this. But they come before the
-- access to every company ends: adding a key checks the lines there are, and without the access it would see none.
DO $$ BEGIN
  ALTER TABLE "hr_bank_accounts"
    ADD CONSTRAINT "hr_bank_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_bank_accounts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

SELECT set_config('app.allow_unscoped_access', '', false);
