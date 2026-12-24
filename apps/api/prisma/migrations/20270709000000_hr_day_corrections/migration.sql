-- HR: what HR corrected on the day of a person. The check-ins stay as they came; a correction lies beside them. Idempotent.
--
-- Rollback: DROP TABLE hr_day_corrections; DROP TYPE "HrHandResult", "HrCorrectionKind";

DO $$ BEGIN CREATE TYPE "HrCorrectionKind" AS ENUM ('TIMES', 'RESULT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrHandResult" AS ENUM ('PRESENT', 'ABSENT', 'UNPAID_LEAVE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A line for each change. Of each kind the newest one that is not undone counts. basis: what the day was then.
CREATE TABLE IF NOT EXISTS "hr_day_corrections" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "HrCorrectionKind" NOT NULL,
    "check_in" TIMESTAMPTZ(6),
    "check_out" TIMESTAMPTZ(6),
    "first" "HrHandResult",
    "second" "HrHandResult",
    "reason" VARCHAR(500) NOT NULL,
    "basis" JSONB NOT NULL,
    "corrected_at" TIMESTAMPTZ(6) NOT NULL,
    "corrected_by_id" UUID,
    "undone_at" TIMESTAMPTZ(6),
    "undone_by_id" UUID,
    CONSTRAINT "hr_day_corrections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_day_corrections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_day_corrections_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_day_corrections_corrected_by_id_fkey" FOREIGN KEY ("corrected_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_day_corrections_undone_by_id_fkey" FOREIGN KEY ("undone_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_day_corrections_content_check" CHECK (
        CASE "kind"
            WHEN 'TIMES' THEN ("check_in" IS NOT NULL OR "check_out" IS NOT NULL) AND "first" IS NULL AND "second" IS NULL
            ELSE "check_in" IS NULL AND "check_out" IS NULL AND "first" IS NOT NULL AND "second" IS NOT NULL
        END
    )
);

CREATE INDEX IF NOT EXISTS "hr_day_corrections_employee_id_date_idx" ON "hr_day_corrections"("employee_id", "date");
CREATE INDEX IF NOT EXISTS "hr_day_corrections_company_id_idx" ON "hr_day_corrections"("company_id");
CREATE INDEX IF NOT EXISTS "hr_day_corrections_corrected_by_id_idx" ON "hr_day_corrections"("corrected_by_id");
CREATE INDEX IF NOT EXISTS "hr_day_corrections_undone_by_id_idx" ON "hr_day_corrections"("undone_by_id");

-- Tenant isolation (fail closed, company scoped), as for the check-ins.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_day_corrections ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_day_corrections_company ON hr_day_corrections;
  EXECUTE format('CREATE POLICY rls_hr_day_corrections_company ON hr_day_corrections USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_day_corrections FORCE ROW LEVEL SECURITY;
END $$;
