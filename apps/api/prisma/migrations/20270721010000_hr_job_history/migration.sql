-- HR: the job of each employee by date, their last day, and until when the login of a leaver works. Idempotent.
--
-- Rollback: DROP TABLE hr_job_lines, hr_last_days; DROP TYPE "HrLegalGroup", "HrLeavingKind";
--   ALTER TABLE hr_home_shops DROP COLUMN applied, DROP COLUMN reason, DROP COLUMN entered_by_id, DROP COLUMN entered_at;
--   ALTER TABLE employees DROP COLUMN job_version;
--   ALTER TABLE company_memberships DROP COLUMN work_ended_at, DROP COLUMN sends_until;
-- An older server deletes coming moves to another shop when it saves a person. The history still names them.

DO $$ BEGIN CREATE TYPE "HrLegalGroup" AS ENUM ('MANAGER', 'SUPERVISOR', 'WORKER', 'TRAVELLING'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrLeavingKind" AS ENUM ('RESIGNED', 'DISMISSED', 'RETRENCHED', 'CONTRACT_ENDED', 'RETIRED', 'DIED', 'OTHER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A line holds until the next one; without a day it holds from any day. own_fields: what the line changed itself.
CREATE TABLE IF NOT EXISTS "hr_job_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "valid_from" DATE,
    "department_id" UUID,
    "designation" TEXT,
    "reports_to_id" UUID,
    "employment_type" "EmploymentType" NOT NULL,
    "legal_group" "HrLegalGroup",
    "apprentice" BOOLEAN NOT NULL DEFAULT false,
    "own_fields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "applied" BOOLEAN NOT NULL,
    "reason" VARCHAR(500),
    "entered_by_id" UUID,
    "entered_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_job_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_job_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_job_lines_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_job_lines_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_job_lines_reports_to_id_fkey" FOREIGN KEY ("reports_to_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- One that was taken back stays; at most one of a person is open.
CREATE TABLE IF NOT EXISTS "hr_last_days" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "kind" "HrLeavingKind" NOT NULL,
    "reason" VARCHAR(500),
    "entered_by_id" UUID,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    "taken_back_by_id" UUID,
    "taken_back_at" TIMESTAMPTZ(6),
    "taken_back_reason" VARCHAR(500),
    "login_closed_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_last_days_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_last_days_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_last_days_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hr_job_lines_company_id_idx" ON "hr_job_lines"("company_id");
CREATE INDEX IF NOT EXISTS "hr_job_lines_department_id_idx" ON "hr_job_lines"("department_id");
CREATE INDEX IF NOT EXISTS "hr_job_lines_reports_to_id_idx" ON "hr_job_lines"("reports_to_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_job_lines_employee_id_valid_from_key" ON "hr_job_lines"("employee_id", "valid_from");
-- NULLs are all different for the index above.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_job_lines_one_first_key" ON "hr_job_lines"("employee_id") WHERE "valid_from" IS NULL;
CREATE INDEX IF NOT EXISTS "hr_last_days_company_id_idx" ON "hr_last_days"("company_id");
CREATE INDEX IF NOT EXISTS "hr_last_days_employee_id_idx" ON "hr_last_days"("employee_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_last_days_one_open_key" ON "hr_last_days"("employee_id") WHERE "taken_back_at" IS NULL;

-- applied: the line has reached the employee's record. An older server writes only lines that have.
ALTER TABLE "hr_home_shops" ADD COLUMN IF NOT EXISTS "applied" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "hr_home_shops" ADD COLUMN IF NOT EXISTS "reason" VARCHAR(500);
ALTER TABLE "hr_home_shops" ADD COLUMN IF NOT EXISTS "entered_by_id" UUID;
ALTER TABLE "hr_home_shops" ADD COLUMN IF NOT EXISTS "entered_at" TIMESTAMPTZ(6);
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "job_version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "work_ended_at" TIMESTAMPTZ(6);
ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "sends_until" TIMESTAMPTZ(6);

-- Tenant isolation (fail closed, company scoped), as for hr_home_shops.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_job_lines', 'hr_last_days'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;

-- Everybody there is starts with the job and the last day of their record. No status changes. What an older server saves
-- during the release, the new one takes in when it starts.
SELECT set_config('app.allow_unscoped_access', 'true', false);

INSERT INTO "hr_job_lines" ("id", "company_id", "employee_id", "valid_from", "department_id", "designation", "reports_to_id", "employment_type", "applied")
SELECT gen_random_uuid(), e."company_id", e."id", NULL, e."department_id", e."designation", e."reports_to_id", e."employment_type", true
FROM "employees" e
WHERE NOT EXISTS (SELECT 1 FROM "hr_job_lines" l WHERE l."employee_id" = e."id");

INSERT INTO "hr_last_days" ("id", "company_id", "employee_id", "day", "kind", "reason", "entered_at")
SELECT gen_random_uuid(), e."company_id", e."id", e."exit_date", 'OTHER', 'Entered before the job history', now()
FROM "employees" e
WHERE e."exit_date" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "hr_last_days" d WHERE d."employee_id" = e."id");

SELECT set_config('app.allow_unscoped_access', '', false);
