-- HR: requests of staff with what happened to each, leave by half days, and the request behind a line of the ledger. It
-- writes no rows. Idempotent.
--
-- Going back: switch hr-leave off, then deploy the older server. The tables can stay: it does not know them. That server shows
-- the days of leave as days to look at, and does not count them again when the roster or a holiday changes. After coming back,
-- the first start counts this leave again. DROP them only while nobody has leave, because it stands nowhere else:
--   ALTER TABLE hr_leave_lines DROP COLUMN request_id;
--   DROP TABLE hr_leave_days, hr_leave_requests, hr_request_steps, hr_requests;
--   DROP TYPE "HrHalf", "HrLeavePart", "HrRequestStepKind", "HrRequestKind";

DO $$ BEGIN CREATE TYPE "HrRequestStatus" AS ENUM ('WAITING', 'APPROVED', 'REJECTED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrRequestKind" AS ENUM ('LEAVE', 'PERMISSION', 'CORRECTION'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrRequestStepKind" AS ENUM ('SENT', 'COUNTED', 'FILED', 'RECORDED', 'MOVED', 'APPROVED', 'REJECTED', 'CHANGED', 'RECOUNTED', 'CANCELLED', 'CANCELLED_BY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrLeavePart" AS ENUM ('WHOLE', 'FIRST', 'SECOND'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrHalf" AS ENUM ('FIRST', 'SECOND'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Never deleted, also not a cancelled one. decided_*: who recorded it, or cancelled it. version: for two people who change it
-- at once.
CREATE TABLE IF NOT EXISTS "hr_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "HrRequestKind" NOT NULL,
    "status" "HrRequestStatus" NOT NULL,
    "key" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "asked_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "changed_by_id" UUID,
    "changed_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_requests_decided_check" CHECK (("status" = 'WAITING') = ("decided_at" IS NULL))
);

-- Rows are only added. before: the dates, days and unpaid days until then. by_id is empty for the server, and a plain id: a
-- foreign key that empties it would be an update, which the trigger refuses.
CREATE TABLE IF NOT EXISTS "hr_request_steps" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "kind" "HrRequestStepKind" NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL,
    "by_id" UUID,
    "comment" VARCHAR(500),
    "before" JSONB,
    CONSTRAINT "hr_request_steps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_request_steps_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_request_steps_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "hr_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- taken_out: single days that HR took out again.
CREATE TABLE IF NOT EXISTS "hr_leave_requests" (
    "request_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "first_day" DATE NOT NULL,
    "last_day" DATE NOT NULL,
    "part" "HrLeavePart" NOT NULL,
    "taken_out" DATE[] NOT NULL DEFAULT ARRAY[]::DATE[],
    CONSTRAINT "hr_leave_requests_pkey" PRIMARY KEY ("request_id"),
    CONSTRAINT "hr_leave_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_requests_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "hr_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- Checked at the end of the statement: deleting a company takes both, and nothing else deletes a type with leave.
    CONSTRAINT "hr_leave_requests_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "hr_leave_types"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_requests_days_check" CHECK ("last_day" >= "first_day" AND "last_day" - "first_day" < 190),
    CONSTRAINT "hr_leave_requests_part_check" CHECK ("part" = 'WHOLE' OR "first_day" = "last_day")
);

-- One row for each half that counts. The key: nobody has two leaves on one half.
CREATE TABLE IF NOT EXISTS "hr_leave_days" (
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "half" "HrHalf" NOT NULL,
    "company_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "paid" BOOLEAN NOT NULL,
    CONSTRAINT "hr_leave_days_pkey" PRIMARY KEY ("employee_id", "date", "half"),
    CONSTRAINT "hr_leave_days_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_days_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_days_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "hr_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_days_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "hr_leave_types"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);

-- The leave behind a line. Days taken for leave, and those that came back, always have one, and the others never.
ALTER TABLE "hr_leave_lines" ADD COLUMN IF NOT EXISTS "request_id" UUID;
ALTER TABLE "hr_leave_lines" DROP CONSTRAINT IF EXISTS "hr_leave_lines_request_id_fkey";
ALTER TABLE "hr_leave_lines" ADD CONSTRAINT "hr_leave_lines_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "hr_requests"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "hr_leave_lines" DROP CONSTRAINT IF EXISTS "hr_leave_lines_request_check";
ALTER TABLE "hr_leave_lines" ADD CONSTRAINT "hr_leave_lines_request_check" CHECK (("kind" IN ('TAKEN', 'RETURNED')) = ("request_id" IS NOT NULL));

-- The same key again gives the stored answer.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_requests_employee_id_key_key" ON "hr_requests"("employee_id", "key");
CREATE INDEX IF NOT EXISTS "hr_requests_company_id_asked_at_id_idx" ON "hr_requests"("company_id", "asked_at", "id");
CREATE INDEX IF NOT EXISTS "hr_requests_decided_by_id_idx" ON "hr_requests"("decided_by_id");
CREATE INDEX IF NOT EXISTS "hr_request_steps_request_id_idx" ON "hr_request_steps"("request_id");
CREATE INDEX IF NOT EXISTS "hr_request_steps_company_id_idx" ON "hr_request_steps"("company_id");
CREATE INDEX IF NOT EXISTS "hr_leave_requests_type_id_idx" ON "hr_leave_requests"("type_id");
CREATE INDEX IF NOT EXISTS "hr_leave_requests_company_id_first_day_idx" ON "hr_leave_requests"("company_id", "first_day");
CREATE INDEX IF NOT EXISTS "hr_leave_days_request_id_idx" ON "hr_leave_days"("request_id");
CREATE INDEX IF NOT EXISTS "hr_leave_days_type_id_idx" ON "hr_leave_days"("type_id");
CREATE INDEX IF NOT EXISTS "hr_leave_days_company_id_date_idx" ON "hr_leave_days"("company_id", "date");
CREATE INDEX IF NOT EXISTS "hr_leave_lines_request_id_idx" ON "hr_leave_lines"("request_id");

DROP TRIGGER IF EXISTS trg_hr_request_steps_append_only ON "hr_request_steps";
CREATE TRIGGER trg_hr_request_steps_append_only
  BEFORE UPDATE OR DELETE ON "hr_request_steps"
  FOR EACH ROW EXECUTE FUNCTION trg_append_only_ledger();

-- Tenant isolation (fail closed, company scoped), as for hr_leave_lines.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_requests', 'hr_request_steps', 'hr_leave_requests', 'hr_leave_days'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
