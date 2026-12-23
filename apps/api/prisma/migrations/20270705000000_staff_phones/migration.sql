-- HR app: the phones of an employee (one approved, others wait for approval), and the renewal token a sign-in replaced,
-- so a lost answer signs nobody out. Idempotent.
--
-- Rollback: DROP TABLE staff_phones; DROP TYPE "StaffPhoneState";
--   ALTER TABLE sessions DROP COLUMN previous_refresh_hash, DROP COLUMN refresh_replaced_at;

DO $$ BEGIN CREATE TYPE "StaffPhoneState" AS ENUM ('APPROVED', 'WAITING', 'REMOVED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "staff_phones" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device_id" VARCHAR(128) NOT NULL,
    "device_name" VARCHAR(100),
    "app_version" VARCHAR(20),
    "state" "StaffPhoneState" NOT NULL,
    "first_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_id" UUID,
    "removed_at" TIMESTAMPTZ(6),
    CONSTRAINT "staff_phones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_phones_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "staff_phones_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "staff_phones_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "staff_phones_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "staff_phones_company_id_employee_id_device_id_key" ON "staff_phones"("company_id", "employee_id", "device_id");
CREATE UNIQUE INDEX IF NOT EXISTS "staff_phones_one_approved_key" ON "staff_phones"("employee_id") WHERE "state" = 'APPROVED';
CREATE INDEX IF NOT EXISTS "staff_phones_employee_id_idx" ON "staff_phones"("employee_id");
CREATE INDEX IF NOT EXISTS "staff_phones_user_id_idx" ON "staff_phones"("user_id");
CREATE INDEX IF NOT EXISTS "staff_phones_decided_by_id_idx" ON "staff_phones"("decided_by_id");

ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "previous_refresh_hash" TEXT;
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "refresh_replaced_at" TIMESTAMPTZ(6);

-- Tenant isolation (fail closed, company scoped), as for staff_logins.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE staff_phones ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_staff_phones_company ON staff_phones;
  EXECUTE format('CREATE POLICY rls_staff_phones_company ON staff_phones USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE staff_phones FORCE ROW LEVEL SECURITY;
END $$;
