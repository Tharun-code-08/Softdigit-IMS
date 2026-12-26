-- HR: what somebody types for one person and one month of the new payroll: days, hours, a bonus, a deduction or arrears, each
-- with a reason. A row is never written over: it is taken out, and another one is added. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema, and does not know what was typed for a month. When the start of the
-- new payroll is to be taken back, do it before going back: the older server deletes the drafts and leaves what was typed. To
-- undo the schema, only while no run has the method FULL, and after the three migrations that follow this one:
--   DROP TABLE hr_pay_inputs; DROP TYPE "HrPayInputKind";

DO $$ BEGIN CREATE TYPE "HrPayInputKind" AS ENUM ('EARNING', 'DEDUCTION', 'ARREARS_BY_HAND', 'UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- key: made once by the page, so the same request adds one row. It counts until it is taken out.
CREATE TABLE IF NOT EXISTS "hr_pay_inputs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "kind" "HrPayInputKind" NOT NULL,
    "component_id" UUID,
    "amount" DECIMAL(14,2),
    "number" DECIMAL(5,2),
    "reason" VARCHAR(500) NOT NULL,
    "key" UUID NOT NULL,
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    "taken_out_by_id" UUID,
    "taken_out_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_pay_inputs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_pay_inputs_month_check" CHECK (EXTRACT(DAY FROM "month") = 1 AND "month" >= '2026-10-01'),
    CONSTRAINT "hr_pay_inputs_taken_out_check" CHECK (("taken_out_at" IS NULL) = ("taken_out_by_id" IS NULL)),
    CONSTRAINT "hr_pay_inputs_component_check" CHECK (("component_id" IS NOT NULL) = ("kind" IN ('EARNING', 'DEDUCTION'))),
    -- COALESCE, because a check that gives NULL lets the row in.
    CONSTRAINT "hr_pay_inputs_value_check" CHECK (
        CASE WHEN "kind" IN ('EARNING', 'DEDUCTION', 'ARREARS_BY_HAND') THEN COALESCE("amount", 0) > 0 AND "number" IS NULL
            ELSE "amount" IS NULL AND "number" IS NOT NULL
        END
    ),
    CONSTRAINT "hr_pay_inputs_number_check" CHECK (
        CASE "kind"
            WHEN 'HOURS' THEN "number" BETWEEN 0 AND 744
            WHEN 'EXTRA_HOURS' THEN "number" > 0 AND "number" <= 744
            WHEN 'HOLIDAYS_WORKED' THEN "number" BETWEEN 1 AND 31 AND "number" = trunc("number")
            WHEN 'UNPAID_DAYS' THEN "number" BETWEEN 0.5 AND 31 AND "number" * 2 = trunc("number" * 2)
            WHEN 'FREE_DAYS' THEN "number" BETWEEN 0.5 AND 31 AND "number" * 2 = trunc("number" * 2)
            ELSE true
        END
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_inputs_company_id_key_key" ON "hr_pay_inputs"("company_id", "key");
-- A number of days or hours counts once for a person and month. Amounts can stand beside each other.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_inputs_one_number_key" ON "hr_pay_inputs"("employee_id", "month", "kind")
    WHERE "taken_out_at" IS NULL AND "kind" IN ('UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS');
CREATE INDEX IF NOT EXISTS "hr_pay_inputs_company_id_month_idx" ON "hr_pay_inputs"("company_id", "month");
CREATE INDEX IF NOT EXISTS "hr_pay_inputs_component_id_idx" ON "hr_pay_inputs"("component_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_pay_inputs ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_pay_inputs_company ON hr_pay_inputs;
  EXECUTE format('CREATE POLICY rls_hr_pay_inputs_company ON hr_pay_inputs USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_pay_inputs FORCE ROW LEVEL SECURITY;
END $$;

-- Last, so that changes to companies, employees and pay parts wait as short as possible. A part with rows stays: NO ACTION,
-- because all that belongs to a company that is deleted goes together.
DO $$ BEGIN
  ALTER TABLE "hr_pay_inputs"
    ADD CONSTRAINT "hr_pay_inputs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_pay_inputs_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_pay_inputs_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "salary_components"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
