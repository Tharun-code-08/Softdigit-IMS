-- HR: what a company owes to the state for its pay: a moved last day, what was paid, and the files that were made. The amounts
-- themselves are never stored: they are added up from the payslips of approved runs. Idempotent.
--
-- Rollback: the server before this one runs on this schema and does not read the tables or the two rows of the law, which stay.
-- To undo it: DROP TABLE hr_due_files, hr_due_payments, hr_dues; DROP TYPE "HrDueFileKind", "HrDueKind";

DO $$ BEGIN CREATE TYPE "HrDueKind" AS ENUM ('PF', 'ESI', 'PROFESSIONAL_TAX', 'WELFARE_FUND', 'INCOME_TAX'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrDueFileKind" AS ENUM ('MONTH', 'ARREARS'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Only for a due whose last day was moved. due_on: null when it is again that of the law.
CREATE TABLE IF NOT EXISTS "hr_dues" (
    "company_id" UUID NOT NULL,
    "kind" "HrDueKind" NOT NULL,
    "period" DATE NOT NULL,
    "due_on" DATE,
    "reason" VARCHAR(500) NOT NULL,
    "version" INTEGER NOT NULL,
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_dues_pkey" PRIMARY KEY ("company_id", "kind", "period"),
    CONSTRAINT "hr_dues_period_check" CHECK (EXTRACT(DAY FROM "period") = 1)
);

-- One row for each challan. Never changed: it is taken back, and another one is entered.
CREATE TABLE IF NOT EXISTS "hr_due_payments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "kind" "HrDueKind" NOT NULL,
    "period" DATE NOT NULL,
    "paid_on" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "interest" DECIMAL(14,2) NOT NULL,
    "fee" DECIMAL(14,2) NOT NULL,
    "challan" VARCHAR(60) NOT NULL,
    "owner_only" BOOLEAN NOT NULL,
    "key" UUID NOT NULL,
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    "taken_back_by_id" UUID,
    "taken_back_at" TIMESTAMPTZ(6),
    "take_back_reason" VARCHAR(500),
    CONSTRAINT "hr_due_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_due_payments_period_check" CHECK (EXTRACT(DAY FROM "period") = 1),
    CONSTRAINT "hr_due_payments_amount_check" CHECK ("amount" >= 0 AND "interest" >= 0 AND "fee" >= 0 AND "amount" + "interest" + "fee" > 0),
    CONSTRAINT "hr_due_payments_taken_back_check" CHECK (num_nonnulls("taken_back_by_id", "taken_back_at", "take_back_reason") IN (0, 3))
);

-- people: who is in the file and with which amounts. Once the return was approved, only what comes on top goes into another file.
CREATE TABLE IF NOT EXISTS "hr_due_files" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "kind" "HrDueKind" NOT NULL,
    "period" DATE NOT NULL,
    "what" "HrDueFileKind" NOT NULL,
    "owner_only" BOOLEAN NOT NULL,
    "people" JSONB NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "made_by_id" UUID NOT NULL,
    "made_at" TIMESTAMPTZ(6) NOT NULL,
    "approved_on" DATE,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_due_files_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_due_files_period_check" CHECK (EXTRACT(DAY FROM "period") = 1),
    CONSTRAINT "hr_due_files_approved_check" CHECK (num_nonnulls("approved_on", "approved_by_id", "approved_at") IN (0, 3))
);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_due_payments_company_id_key_key" ON "hr_due_payments"("company_id", "key");
CREATE INDEX IF NOT EXISTS "hr_due_payments_company_id_kind_period_idx" ON "hr_due_payments"("company_id", "kind", "period");
CREATE INDEX IF NOT EXISTS "hr_due_files_company_id_kind_period_idx" ON "hr_due_files"("company_id", "kind", "period");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_dues', 'hr_due_payments', 'hr_due_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;

-- The day of the month after the salary month.
SELECT set_config('app.hr_law_migration', 'true', false);
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('', 'PF_DUE', '2026-06-29', '{"day": 15}', 'Employees'' Provident Funds Scheme 2026', '2026-12-23'),
  ('', 'ESI_DUE', '2026-11-21', '{"day": 15}', 'ESI (General) Regulations 2026', '2026-12-23')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);

-- Last, so that changes to companies wait as short as possible.
DO $$ BEGIN ALTER TABLE "hr_dues" ADD CONSTRAINT "hr_dues_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "hr_due_payments" ADD CONSTRAINT "hr_due_payments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "hr_due_files" ADD CONSTRAINT "hr_due_files_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
