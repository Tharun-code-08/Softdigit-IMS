-- HR: what HR decided about the professional tax of a person for a half-year. This and each of the next three changes one table of
-- the pay: a migration that holds two of them can wait for somebody who uses both in another order, and they for it. Writes no rows.
-- Idempotent.
--
-- Rollback: the server before this one runs on this schema and does not know the choices, so they can stay. To undo it, only while no
-- run with professional tax has left the draft:
--   DROP TABLE hr_pt_choices;

-- amount: empty when the rule gives it. proposed: what was proposed when HR decided. not_before: the first month in which it may be
-- taken.
CREATE TABLE IF NOT EXISTS "hr_pt_choices" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "half_year" DATE NOT NULL,
    "amount" INTEGER,
    "proposed" INTEGER,
    "not_before" DATE,
    "reason" VARCHAR(500),
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_pt_choices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_pt_choices_half_year_check" CHECK (EXTRACT(DAY FROM "half_year") = 1 AND EXTRACT(MONTH FROM "half_year") IN (4, 10)),
    CONSTRAINT "hr_pt_choices_amount_check" CHECK ("amount" >= 0 AND "proposed" >= 0),
    CONSTRAINT "hr_pt_choices_proposed_check" CHECK ("proposed" IS NULL OR "amount" IS NOT NULL),
    CONSTRAINT "hr_pt_choices_not_before_check" CHECK (EXTRACT(DAY FROM "not_before") = 1 AND "not_before" > "half_year"),
    CONSTRAINT "hr_pt_choices_some_check" CHECK (num_nonnulls("amount", "not_before") >= 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_pt_choices_employee_id_half_year_key" ON "hr_pt_choices"("employee_id", "half_year");
CREATE INDEX IF NOT EXISTS "hr_pt_choices_company_id_idx" ON "hr_pt_choices"("company_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_pt_choices ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_pt_choices_company ON hr_pt_choices;
  EXECUTE format('CREATE POLICY rls_hr_pt_choices_company ON hr_pt_choices USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_pt_choices FORCE ROW LEVEL SECURITY;
END $$;

-- Last, so that changes to companies and employees wait as short as possible.
DO $$ BEGIN
  ALTER TABLE "hr_pt_choices"
    ADD CONSTRAINT "hr_pt_choices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_pt_choices_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
