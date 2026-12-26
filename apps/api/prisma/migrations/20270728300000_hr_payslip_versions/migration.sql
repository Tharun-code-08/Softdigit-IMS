-- HR: the payslips that were given out, each version with its file, and what was printed on them. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema and reads neither the column nor the tables. To undo it, delete the
-- files whose storage_key stands in payslip_files, then
--   DROP TABLE payslip_files, payslip_versions; ALTER TABLE payslips DROP COLUMN printed;
-- but only while no run of the new payroll is past the draft.

-- The facts beside the lines, as they were when the run was sent for review. Null in a draft and in every SIMPLE run.
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "printed" JSONB;

-- run_id and payslip_id are plain ids: a payslip that was given out is kept, also when the run is calculated again without the
-- person or a draft is deleted. printed: the whole content, with only the last digits of the numbers.
CREATE TABLE IF NOT EXISTS "payslip_versions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "payslip_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "version" INTEGER NOT NULL,
    "owner_only" BOOLEAN NOT NULL,
    "printed" JSONB NOT NULL,
    "released_by_id" UUID NOT NULL,
    "released_at" TIMESTAMPTZ(6) NOT NULL,
    "opened_at" TIMESTAMPTZ(6),
    "taken_back_by_id" UUID,
    "taken_back_at" TIMESTAMPTZ(6),
    "file_tries" INTEGER NOT NULL DEFAULT 0,
    "file_next_at" TIMESTAMPTZ(6),
    "file_key" TEXT,
    "file_problem" VARCHAR(20),
    CONSTRAINT "payslip_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payslip_versions_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "payslip_versions_version_check" CHECK ("version" > 0),
    CONSTRAINT "payslip_versions_taken_back_check" CHECK (num_nonnulls("taken_back_by_id", "taken_back_at") IN (0, 2))
);

-- The PDF of a version, encrypted. Its key is here, sealed with the vault.
CREATE TABLE IF NOT EXISTS "payslip_files" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "storage_key" TEXT NOT NULL,
    "kek_id" VARCHAR(32) NOT NULL,
    "wrapped_key" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    CONSTRAINT "payslip_files_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "payslip_versions_run_id_employee_id_month_version_key" ON "payslip_versions"("run_id", "employee_id", "month", "version");
-- At most one that counts.
CREATE UNIQUE INDEX IF NOT EXISTS "payslip_versions_one_released_key" ON "payslip_versions"("run_id", "employee_id", "month") WHERE "taken_back_at" IS NULL;
CREATE INDEX IF NOT EXISTS "payslip_versions_company_id_employee_id_idx" ON "payslip_versions"("company_id", "employee_id");
CREATE INDEX IF NOT EXISTS "payslip_files_company_id_idx" ON "payslip_files"("company_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['payslip_versions', 'payslip_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;

-- Last, so that changes to companies and employees wait as short as possible. An employee with a payslip stays: NO ACTION,
-- because all that belongs to a company that is deleted goes together.
DO $$ BEGIN
  ALTER TABLE "payslip_versions"
    ADD CONSTRAINT "payslip_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "payslip_versions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "payslip_files"
    ADD CONSTRAINT "payslip_files_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "payslip_files_id_fkey" FOREIGN KEY ("id") REFERENCES "payslip_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
