-- Payroll: the salary component catalogue, per-employee structure lines, monthly runs
-- and payslips, all company scoped. A structure change appends a new row (supersededAt
-- set on the old one), so an approved run keeps the values it was calculated with.

DO $$ BEGIN CREATE TYPE "SalaryComponentType" AS ENUM ('EARNING', 'DEDUCTION'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'REVIEW', 'APPROVED', 'PAID'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "salary_components" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" "SalaryComponentType" NOT NULL DEFAULT 'EARNING',
  "is_statutory" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "salary_components_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "employee_salary_structure_lines" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "component_id" UUID NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "effective_from" DATE NOT NULL,
  "superseded_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by_id" UUID,
  CONSTRAINT "employee_salary_structure_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "payroll_runs" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "period_year" INTEGER NOT NULL,
  "period_month" INTEGER NOT NULL,
  "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
  "gross_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "deductions_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "net_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "employee_count" INTEGER NOT NULL DEFAULT 0,
  "reviewed_by_id" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "approved_by_id" UUID,
  "approved_at" TIMESTAMPTZ(6),
  "paid_by_id" UUID,
  "paid_at" TIMESTAMPTZ(6),
  "payment_reference" TEXT,
  "notes" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "payslips" (
  "id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "gross" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "net" DECIMAL(14,2) NOT NULL DEFAULT 0,
  CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "payslip_lines" (
  "id" UUID NOT NULL,
  "payslip_id" UUID NOT NULL,
  "component_id" UUID,
  "name" TEXT NOT NULL,
  "type" "SalaryComponentType" NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payslip_lines_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF to_regclass('public.companies') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_components_company_id_fkey') THEN
      ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_salary_structure_lines_company_id_fkey') THEN
      ALTER TABLE "employee_salary_structure_lines" ADD CONSTRAINT "employee_salary_structure_lines_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_company_id_fkey') THEN
      ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.employees') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_salary_structure_lines_employee_id_fkey') THEN
      ALTER TABLE "employee_salary_structure_lines" ADD CONSTRAINT "employee_salary_structure_lines_employee_id_fkey"
        FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payslips_employee_id_fkey') THEN
      ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employee_id_fkey"
        FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.salary_components') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_salary_structure_lines_component_id_fkey') THEN
      ALTER TABLE "employee_salary_structure_lines" ADD CONSTRAINT "employee_salary_structure_lines_component_id_fkey"
        FOREIGN KEY ("component_id") REFERENCES "salary_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payslip_lines_component_id_fkey') THEN
      ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_component_id_fkey"
        FOREIGN KEY ("component_id") REFERENCES "salary_components"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.payroll_runs') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payslips_run_id_fkey') THEN
      ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_fkey"
        FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payslip_lines_payslip_id_fkey') THEN
      ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_payslip_id_fkey"
        FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "salary_components_company_id_code_key"
  ON "salary_components"("company_id", "code");
CREATE INDEX IF NOT EXISTS "salary_components_company_id_is_active_idx"
  ON "salary_components"("company_id", "is_active");
CREATE UNIQUE INDEX IF NOT EXISTS "employee_salary_structure_lines_employee_id_component_id_effective_from_key"
  ON "employee_salary_structure_lines"("employee_id", "component_id", "effective_from");
CREATE INDEX IF NOT EXISTS "employee_salary_structure_lines_company_id_employee_id_superseded_at_idx"
  ON "employee_salary_structure_lines"("company_id", "employee_id", "superseded_at");
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_runs_company_id_period_year_period_month_key"
  ON "payroll_runs"("company_id", "period_year", "period_month");
CREATE INDEX IF NOT EXISTS "payroll_runs_company_id_status_idx"
  ON "payroll_runs"("company_id", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "payslips_run_id_employee_id_key"
  ON "payslips"("run_id", "employee_id");
CREATE INDEX IF NOT EXISTS "payslips_company_id_employee_id_idx"
  ON "payslips"("company_id", "employee_id");
CREATE INDEX IF NOT EXISTS "payslip_lines_payslip_id_idx"
  ON "payslip_lines"("payslip_id");

-- Tenant isolation (fail closed, company scoped).
-- payslip_lines carries no company_id of its own (it belongs to a payslip), so it gets a
-- parent-scoped policy: a line is visible/writable only when its payslip is in the company.
DO $$
DECLARE
  t text;
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  lineCond text := format(
    '(%s OR EXISTS (SELECT 1 FROM "payslips" ps WHERE ps.id = "payslip_lines"."payslip_id" AND ps.company_id = %s))',
    unscoped, company);
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'salary_components', 'employee_salary_structure_lines', 'payroll_runs', 'payslips'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', t);
    EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', t, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  EXECUTE 'ALTER TABLE "payslip_lines" ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_payslip_lines_company ON "payslip_lines"';
  EXECUTE format('CREATE POLICY rls_payslip_lines_company ON %I USING %s WITH CHECK %s', 'payslip_lines', lineCond, lineCond);
  EXECUTE 'ALTER TABLE "payslip_lines" FORCE ROW LEVEL SECURITY';
END $$;
