-- HR: changes of pay and of accounts that wait for the Owner, and what each person was paid before the first month of the new
-- payroll. Writes no rows. Idempotent.
--
-- Rollback: before going back, the Owner decides about every change that waits, and the setting PAYROLL_APPROVAL is OWNER. An older
-- server knows neither: what HR changes would count at once, and what waits would lie here unseen. The opening totals can stay. To
-- undo the schema, only when no company needs them any more, because the totals stand nowhere else:
--   DROP TABLE hr_pay_changes, hr_opening_totals; DROP TYPE "HrPayChangeKind", "HrPayChangeState";

DO $$ BEGIN CREATE TYPE "HrPayChangeKind" AS ENUM ('PAY_SET', 'PAY_END', 'BANK', 'UPI'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPayChangeState" AS ENUM ('WAITING', 'CONFIRMED', 'REFUSED', 'REPLACED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- day: the first one, and for PAY_END the last one. pay_type: as it was when somebody asked, because the person can be paid in
-- another way before the Owner decides. The number is sealed as in employee_secrets; it and the UPI ID go with the decision.
-- history_id: the line of hr_history that asks, with the notice to the Owner, which goes when the change is decided.
-- is_none: no account, or no UPI ID, from that day on. It stays, so that what was refused can still be said.
CREATE TABLE IF NOT EXISTS "hr_pay_changes" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "HrPayChangeKind" NOT NULL,
    "component_id" UUID,
    "line_id" UUID,
    "unit" "PayLineUnit",
    "amount" DECIMAL(14,2),
    "pay_type" "PayType",
    "day" DATE NOT NULL,
    "holder" TEXT,
    "ifsc" TEXT,
    "hint" VARCHAR(4),
    "kek_id" VARCHAR(32),
    "wrapped_key" TEXT,
    "ciphertext" TEXT,
    "upi_id" TEXT,
    "is_none" BOOLEAN NOT NULL DEFAULT false,
    "reason" VARCHAR(500),
    "state" "HrPayChangeState" NOT NULL DEFAULT 'WAITING',
    "asked_by_id" UUID NOT NULL,
    "asked_at" TIMESTAMPTZ(6) NOT NULL,
    "history_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_reason" VARCHAR(500),
    CONSTRAINT "hr_pay_changes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_pay_changes_kind_check" CHECK (
        CASE "kind"
            WHEN 'PAY_SET' THEN num_nulls("component_id", "unit", "amount", "pay_type") = 0 AND num_nonnulls("line_id", "holder", "ifsc", "ciphertext", "upi_id") = 0
            WHEN 'PAY_END' THEN num_nulls("component_id", "line_id") = 0 AND num_nonnulls("unit", "amount", "pay_type", "holder", "ifsc", "ciphertext", "upi_id") = 0
            WHEN 'BANK' THEN num_nonnulls("component_id", "line_id", "unit", "amount", "pay_type", "upi_id") = 0
            ELSE num_nonnulls("component_id", "line_id", "unit", "amount", "pay_type", "holder", "ifsc", "ciphertext") = 0
        END
    ),
    CONSTRAINT "hr_pay_changes_number_check" CHECK (num_nonnulls("hint", "kek_id", "wrapped_key", "ciphertext") IN (0, 4)),
    CONSTRAINT "hr_pay_changes_decided_check" CHECK (
        num_nonnulls("decided_by_id", "decided_at") = CASE "state" WHEN 'WAITING' THEN 0 ELSE 2 END AND ("state" = 'REFUSED') = ("decision_reason" IS NOT NULL)
    ),
    CONSTRAINT "hr_pay_changes_kept_check" CHECK ("state" = 'WAITING' OR num_nonnulls("ciphertext", "upi_id") = 0),
    CONSTRAINT "hr_pay_changes_none_check" CHECK (
        CASE WHEN "is_none" THEN "kind" IN ('BANK', 'UPI') AND num_nonnulls("holder", "ifsc", "ciphertext", "upi_id") = 0
            ELSE "kind" NOT IN ('BANK', 'UPI') OR "state" <> 'WAITING' OR num_nonnulls("holder", "ifsc", "ciphertext", "upi_id") > 0
        END
    )
);

-- One row for a person. The salaries of the months from April up to the one before first_month, whenever they were paid, and what
-- was taken from them. Professional tax: 0 is "not taken yet", empty is "nobody has said".
CREATE TABLE IF NOT EXISTS "hr_opening_totals" (
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "first_month" DATE NOT NULL,
    "pay" DECIMAL(14,2) NOT NULL,
    "pay_without_bonus" DECIMAL(14,2) NOT NULL,
    "income_tax" DECIMAL(14,2) NOT NULL,
    "last_year_pay" DECIMAL(14,2),
    "pt_first_half" DECIMAL(8,2),
    "pt_second_half" DECIMAL(8,2),
    "version" INTEGER NOT NULL,
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_opening_totals_pkey" PRIMARY KEY ("employee_id"),
    CONSTRAINT "hr_opening_totals_month_check" CHECK (EXTRACT(DAY FROM "first_month") = 1),
    -- LEAST passes over what is empty.
    CONSTRAINT "hr_opening_totals_amounts_check" CHECK (
        LEAST("pay", "pay_without_bonus", "income_tax", "last_year_pay", "pt_first_half", "pt_second_half") >= 0 AND GREATEST("pay_without_bonus", "income_tax") <= "pay"
    )
);

-- One change waits for each part of a person, and one for each way to be paid.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_changes_one_part_key" ON "hr_pay_changes"("employee_id", "component_id") WHERE "state" = 'WAITING' AND "component_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_changes_one_account_key" ON "hr_pay_changes"("employee_id", "kind") WHERE "state" = 'WAITING' AND "kind" IN ('BANK', 'UPI');
CREATE INDEX IF NOT EXISTS "hr_pay_changes_company_id_state_idx" ON "hr_pay_changes"("company_id", "state");
CREATE INDEX IF NOT EXISTS "hr_pay_changes_component_id_idx" ON "hr_pay_changes"("component_id");
CREATE INDEX IF NOT EXISTS "hr_pay_changes_line_id_idx" ON "hr_pay_changes"("line_id");
CREATE INDEX IF NOT EXISTS "hr_pay_changes_kek_id_idx" ON "hr_pay_changes"("kek_id");
CREATE INDEX IF NOT EXISTS "hr_opening_totals_company_id_idx" ON "hr_opening_totals"("company_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_pay_changes', 'hr_opening_totals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;

-- Last, so that changes to companies, employees and pay wait as short as possible, and the pay lines before their parts, as whoever
-- changes a part writes them. A part with rows stays: NO ACTION, because all that belongs to a company that is deleted goes together.
DO $$ BEGIN
  ALTER TABLE "hr_opening_totals"
    ADD CONSTRAINT "hr_opening_totals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_opening_totals_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "hr_pay_changes"
    ADD CONSTRAINT "hr_pay_changes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_pay_changes_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_pay_changes_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "employee_salary_structure_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_pay_changes_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "salary_components"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
