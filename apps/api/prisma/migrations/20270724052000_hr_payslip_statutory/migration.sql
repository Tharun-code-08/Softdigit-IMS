-- HR: what counted for PF and ESI on a payslip of the new payroll, and what the person and the company pay. Writes no rows.
-- Idempotent.
--
-- Rollback: the server before this one runs on this schema. It calculates the same payslips again without these rows, and they
-- would count again with this server, so before going back run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM payslip_statutory;
--   UPDATE payroll_runs SET pf_admin = 0, wage_method = NULL WHERE method = 'FULL' AND status = 'DRAFT';
-- To undo the schema: DROP TABLE payslip_statutory;

-- A row for each salary month that the payslip pays for, so a payslip is the sum of its rows. pf_wages: what the employee pays on.
-- law: the first day of each row of hr_law_values that was used, by its key.
CREATE TABLE IF NOT EXISTS "payslip_statutory" (
    "payslip_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "company_id" UUID NOT NULL,
    "wages" DECIMAL(14,2) NOT NULL,
    "pf_cover" "HrPfCoverKind",
    "pf_employee_on" "HrPfBase",
    "pf_employer_on" "HrPfBase",
    "pf_wages" DECIMAL(14,2),
    "pension_wages" DECIMAL(14,2),
    "insurance_wages" DECIMAL(14,2),
    "pf_employee" DECIMAL(14,2),
    "pension" DECIMAL(14,2),
    "pf_employer" DECIMAL(14,2),
    "insurance" DECIMAL(14,2),
    "esi_wages" DECIMAL(14,2),
    "esi_employee" DECIMAL(14,2),
    "esi_employer" DECIMAL(14,2),
    "law" JSONB NOT NULL,
    CONSTRAINT "payslip_statutory_pkey" PRIMARY KEY ("payslip_id", "month"),
    CONSTRAINT "payslip_statutory_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    -- All of a scheme or nothing: nothing for somebody who is not in it, and in a company that is not registered.
    CONSTRAINT "payslip_statutory_pf_check" CHECK (
        num_nonnulls("pf_cover", "pf_employee_on", "pf_employer_on", "pf_wages", "pension_wages", "insurance_wages", "pf_employee", "pension", "pf_employer", "insurance") IN (0, 10)
        AND "pf_cover" IS DISTINCT FROM 'OUT'
    ),
    CONSTRAINT "payslip_statutory_esi_check" CHECK (num_nonnulls("esi_wages", "esi_employee", "esi_employer") IN (0, 3))
);

CREATE INDEX IF NOT EXISTS "payslip_statutory_company_id_month_idx" ON "payslip_statutory"("company_id", "month");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE payslip_statutory ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_payslip_statutory_company ON payslip_statutory;
  EXECUTE format('CREATE POLICY rls_payslip_statutory_company ON payslip_statutory USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE payslip_statutory FORCE ROW LEVEL SECURITY;
END $$;

-- Last, so that changes to companies and payslips wait as short as possible.
DO $$ BEGIN
  ALTER TABLE "payslip_statutory"
    ADD CONSTRAINT "payslip_statutory_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "payslip_statutory_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
