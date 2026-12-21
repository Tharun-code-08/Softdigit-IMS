-- HR (employees): the departments lookup and the employee master, both company scoped.
-- Employee records are HR master data, separate from logins (an optional user_id link).
-- The three enums must exist before the employees CREATE TABLE references them.

DO $$ BEGIN CREATE TYPE "EmploymentType" AS ENUM ('FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'ON_NOTICE', 'EXITED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "PayType" AS ENUM ('MONTHLY', 'HOURLY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "departments" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "employees" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "employee_code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT,
  "phone" TEXT,
  "date_of_birth" DATE,
  "gender" TEXT,
  "address" TEXT,
  "emergency_contact" TEXT,
  "id_proof_type" TEXT,
  "id_proof_number" TEXT,
  "department_id" UUID,
  "designation" TEXT,
  "employment_type" "EmploymentType" NOT NULL DEFAULT 'FULL_TIME',
  "joining_date" DATE,
  "exit_date" DATE,
  "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
  "reports_to_id" UUID,
  "shop_id" UUID,
  "user_id" UUID,
  "pay_type" "PayType" NOT NULL DEFAULT 'MONTHLY',
  "basic_salary" DECIMAL(14,2),
  "bank_account_name" TEXT,
  "bank_account_number" TEXT,
  "bank_ifsc" TEXT,
  "upi_id" TEXT,
  "notes" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" UUID,
  "updated_by_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF to_regclass('public.companies') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'departments_company_id_fkey') THEN
      ALTER TABLE "departments" ADD CONSTRAINT "departments_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_company_id_fkey') THEN
      ALTER TABLE "employees" ADD CONSTRAINT "employees_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.departments') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_department_id_fkey') THEN
    ALTER TABLE "employees" ADD CONSTRAINT "employees_department_id_fkey"
      FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF to_regclass('public.shops') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_shop_id_fkey') THEN
    ALTER TABLE "employees" ADD CONSTRAINT "employees_shop_id_fkey"
      FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF to_regclass('public.users') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_user_id_key') THEN
    ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_key" UNIQUE ("user_id");
    ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF to_regclass('public.employees') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_reports_to_id_fkey') THEN
    ALTER TABLE "employees" ADD CONSTRAINT "employees_reports_to_id_fkey"
      FOREIGN KEY ("reports_to_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "employees_company_id_employee_code_key"
  ON "employees"("company_id", "employee_code");
CREATE UNIQUE INDEX IF NOT EXISTS "departments_company_id_name_key"
  ON "departments"("company_id", "name");
CREATE INDEX IF NOT EXISTS "employees_company_id_name_idx"
  ON "employees"("company_id", "name");
CREATE INDEX IF NOT EXISTS "employees_company_id_department_id_idx"
  ON "employees"("company_id", "department_id");
CREATE INDEX IF NOT EXISTS "employees_company_id_status_idx"
  ON "employees"("company_id", "status");
CREATE INDEX IF NOT EXISTS "departments_company_id_is_active_idx"
  ON "departments"("company_id", "is_active");

-- Tenant isolation (fail closed, company scoped): a row is visible or writable only
-- inside its own company's context, or with explicit unscoped (system) access.
DO $$
DECLARE
  t text;
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  FOREACH t IN ARRAY ARRAY['departments', 'employees'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', t);
    EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', t, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
