-- HR: requests of staff to correct one of their own days, each with the answer of HR. The day itself is only ever changed by
-- the line in hr_day_corrections that correction_id points to. Idempotent.
--
-- Rollback: DROP TABLE hr_correction_requests; DROP TYPE "HrRequestStatus";

DO $$ BEGIN CREATE TYPE "HrRequestStatus" AS ENUM ('WAITING', 'APPROVED', 'REJECTED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- recorded_*: the times that counted when it was sent. decided_at is also when the person took it back.
CREATE TABLE IF NOT EXISTS "hr_correction_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "date" DATE NOT NULL,
    "check_in" TIMESTAMPTZ(6),
    "check_out" TIMESTAMPTZ(6),
    "recorded_check_in" TIMESTAMPTZ(6),
    "recorded_check_out" TIMESTAMPTZ(6),
    "recorded_closed_at" TIMESTAMPTZ(6),
    "reason" VARCHAR(500) NOT NULL,
    "asked_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "HrRequestStatus" NOT NULL DEFAULT 'WAITING',
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_id" UUID,
    "comment" VARCHAR(500),
    "correction_id" UUID,
    CONSTRAINT "hr_correction_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_correction_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_correction_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_correction_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_correction_requests_correction_id_fkey" FOREIGN KEY ("correction_id") REFERENCES "hr_day_corrections"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_correction_requests_times_check" CHECK ("check_in" IS NOT NULL OR "check_out" IS NOT NULL),
    -- Who decided and the correction can go away later, so an answer is not asked for them.
    CONSTRAINT "hr_correction_requests_answer_check" CHECK (
        CASE "status"
            WHEN 'WAITING' THEN "decided_at" IS NULL AND "decided_by_id" IS NULL AND "comment" IS NULL AND "correction_id" IS NULL
            WHEN 'APPROVED' THEN "decided_at" IS NOT NULL
            WHEN 'REJECTED' THEN "decided_at" IS NOT NULL AND "comment" IS NOT NULL AND "correction_id" IS NULL
            ELSE "decided_at" IS NOT NULL AND "decided_by_id" IS NULL AND "comment" IS NULL AND "correction_id" IS NULL
        END
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_correction_requests_employee_id_key_key" ON "hr_correction_requests"("employee_id", "key");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_correction_requests_correction_id_key" ON "hr_correction_requests"("correction_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_correction_requests_one_waiting_key" ON "hr_correction_requests"("employee_id", "date") WHERE "status" = 'WAITING';
CREATE INDEX IF NOT EXISTS "hr_correction_requests_employee_id_asked_at_idx" ON "hr_correction_requests"("employee_id", "asked_at");
CREATE INDEX IF NOT EXISTS "hr_correction_requests_company_id_status_decided_at_idx" ON "hr_correction_requests"("company_id", "status", "decided_at");
CREATE INDEX IF NOT EXISTS "hr_correction_requests_decided_by_id_idx" ON "hr_correction_requests"("decided_by_id");

-- Tenant isolation (fail closed, company scoped), as for the corrections.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_correction_requests ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_correction_requests_company ON hr_correction_requests;
  EXECUTE format('CREATE POLICY rls_hr_correction_requests_company ON hr_correction_requests USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_correction_requests FORCE ROW LEVEL SECURITY;
END $$;
