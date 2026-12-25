-- HR: each person has decisions by month about PF and ESI, with the few facts they ask for. Alone, because new tables that point
-- to the employees and the companies wait for whoever is changing one of those, and nobody who reads or changes pay should wait
-- with them: see 20270724010000_hr_salary. Writes no rows. Idempotent.
--
-- Rollback: the older server runs on this schema and does not know these tables. To undo the schema as well, before that of
-- 20270724011000_hr_pay_line_units:
--   DROP TABLE hr_person_statutory, hr_pf_covers, hr_esi_covers;

-- One row for a person, made by the first cover or fact. version: goes up with each of them.
CREATE TABLE IF NOT EXISTS "hr_person_statutory" (
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "disability_from" DATE,
    "not_paid_from" DATE,
    "not_paid_reason" VARCHAR(500),
    "version" INTEGER NOT NULL,
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_person_statutory_pkey" PRIMARY KEY ("employee_id"),
    CONSTRAINT "hr_person_statutory_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_person_statutory_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_person_statutory_not_paid_check" CHECK (("not_paid_from" IS NULL) = ("not_paid_reason" IS NULL) AND EXTRACT(DAY FROM "not_paid_from") = 1)
);

-- Whether a person is in PF from a month on, until the next line. The first line holds for every month before it too.
-- proposed: what the server proposed then, empty when it could only ask.
CREATE TABLE IF NOT EXISTS "hr_pf_covers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "cover" "HrPfCoverKind" NOT NULL,
    "employee_on" "HrPfBase" NOT NULL,
    "employer_on" "HrPfBase" NOT NULL,
    "proposed" "HrPfCoverKind",
    "reason" VARCHAR(500),
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_pf_covers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_pf_covers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_pf_covers_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_pf_covers_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "hr_pf_covers_employer_on_check" CHECK ("employer_on" = 'CEILING' OR "employee_on" = 'FULL_PAY'),
    CONSTRAINT "hr_pf_covers_out_check" CHECK ("cover" <> 'OUT' OR ("employee_on" = 'CEILING' AND "employer_on" = 'CEILING'))
);

-- The same for ESI. until: the last day of the half-year in which somebody above the limit still stays in.
CREATE TABLE IF NOT EXISTS "hr_esi_covers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "cover" "HrEsiCoverKind" NOT NULL,
    "until" DATE,
    "proposed" "HrEsiCoverKind",
    "reason" VARCHAR(500),
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_esi_covers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_esi_covers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_esi_covers_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_esi_covers_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "hr_esi_covers_until_check" CHECK (
        ("cover" = 'UNTIL_PERIOD_END') = ("until" IS NOT NULL)
        AND (EXTRACT(MONTH FROM "until"), EXTRACT(DAY FROM "until")) IN ((3, 31), (9, 30))
    )
);

CREATE INDEX IF NOT EXISTS "hr_person_statutory_company_id_idx" ON "hr_person_statutory"("company_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pf_covers_employee_id_month_key" ON "hr_pf_covers"("employee_id", "month");
CREATE INDEX IF NOT EXISTS "hr_pf_covers_company_id_idx" ON "hr_pf_covers"("company_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_esi_covers_employee_id_month_key" ON "hr_esi_covers"("employee_id", "month");
CREATE INDEX IF NOT EXISTS "hr_esi_covers_company_id_idx" ON "hr_esi_covers"("company_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_person_statutory', 'hr_pf_covers', 'hr_esi_covers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
