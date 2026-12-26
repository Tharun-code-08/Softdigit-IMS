-- HR: an advance with its plan, the parts of pay that was too much, and what somebody paid back outside payroll or the company gave up.
-- This and each of the next three changes one table that is in use: a migration that holds two of them can wait for somebody who uses
-- both in another order, and they for it. Idempotent.
--
-- Rollback: the server before this one runs on this schema, as 20270724090000_hr_owed_kinds says. To undo it, only while there is no
-- advance and nothing was paid back; the row of the law stays:
--   DROP TABLE hr_owed_payments; DROP TYPE "HrPaidBackHow"; DROP INDEX hr_owed_company_id_key_key;
--   ALTER TABLE hr_owed DROP COLUMN given_on, DROP COLUMN monthly_cut, DROP COLUMN first_cut, DROP COLUMN reason, DROP COLUMN key,
--     DROP COLUMN made_by_id, DROP COLUMN parts, DROP COLUMN skipped, DROP COLUMN version, DROP COLUMN changed_by_id, DROP COLUMN changed_at;

DO $$ BEGIN CREATE TYPE "HrPaidBackHow" AS ENUM ('CASH', 'BANK', 'UPI', 'CHEQUE', 'GIVEN_UP', 'MISTAKE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- GIVEN_UP, MISTAKE: no money came back, and the rest is not asked for any more. A row is never written over: it is taken back.
-- key: made once by the page, so the same request adds one row.
CREATE TABLE IF NOT EXISTS "hr_owed_payments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "owed_id" UUID NOT NULL,
    "how" "HrPaidBackHow" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "paid_on" DATE NOT NULL,
    "reference" VARCHAR(100),
    "reason" VARCHAR(500),
    "key" UUID NOT NULL,
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    "taken_back_by_id" UUID,
    "taken_back_at" TIMESTAMPTZ(6),
    "taken_back_reason" VARCHAR(500),
    CONSTRAINT "hr_owed_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_owed_payments_value_check" CHECK (
        "amount" > 0 AND ("how" NOT IN ('BANK', 'UPI', 'CHEQUE') OR "reference" IS NOT NULL) AND ("how" NOT IN ('GIVEN_UP', 'MISTAKE') OR "reason" IS NOT NULL)
    ),
    CONSTRAINT "hr_owed_payments_taken_back_check" CHECK (num_nonnulls("taken_back_by_id", "taken_back_at", "taken_back_reason") IN (0, 3))
);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_owed_payments_company_id_key_key" ON "hr_owed_payments"("company_id", "key");
CREATE INDEX IF NOT EXISTS "hr_owed_payments_owed_id_idx" ON "hr_owed_payments"("owed_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_owed_payments ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_owed_payments_company ON hr_owed_payments;
  EXECUTE format('CREATE POLICY rls_hr_owed_payments_company ON hr_owed_payments USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_owed_payments FORCE ROW LEVEL SECURITY;
END $$;

SELECT set_config('app.hr_law_migration', 'true', false);
-- So many months of pay for all open advances together, paid back in so many cuts, each at most so great a part of the pay. The first
-- day of the rule is not known. 1900-01-01: for every day that can come up here.
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('TN', 'ADVANCE_LIMITS', '1900-01-01', '{"months": 2, "cuts": 12, "part": 3}', 'Tamil Nadu Shops and Establishments Rules 1948, r. 13', '2026-12-23')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);

-- first_cut: the first month in which something is taken. skipped: months in which nothing is. parts: how the amount of pay that was too
-- much is made up.
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "given_on" DATE;
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "monthly_cut" DECIMAL(14,2);
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "first_cut" DATE;
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "reason" VARCHAR(500);
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "key" UUID;
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "made_by_id" UUID;
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "parts" JSONB;
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "skipped" DATE[] NOT NULL DEFAULT ARRAY[]::DATE[];
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "changed_by_id" UUID;
ALTER TABLE "hr_owed" ADD COLUMN IF NOT EXISTS "changed_at" TIMESTAMPTZ(6);
-- An advance has its plan, and nothing else has one.
ALTER TABLE "hr_owed" DROP CONSTRAINT IF EXISTS "hr_owed_advance_check";
ALTER TABLE "hr_owed" ADD CONSTRAINT "hr_owed_advance_check" CHECK (
    num_nonnulls("given_on", "monthly_cut", "first_cut", "reason", "key", "made_by_id") = CASE WHEN "kind" = 'ADVANCE' THEN 6 ELSE 0 END
    AND ("kind" = 'ADVANCE' OR "skipped" = ARRAY[]::DATE[])
);
ALTER TABLE "hr_owed" DROP CONSTRAINT IF EXISTS "hr_owed_shape_check";
ALTER TABLE "hr_owed" ADD CONSTRAINT "hr_owed_shape_check" CHECK (
    ("kind" = 'ADVANCE') = ("run_id" IS NULL) AND ("kind" = 'ADVANCE') = ("month" IS NULL)
    AND ("kind" = 'OVERPAID') = ("parts" IS NOT NULL) AND ("kind" = 'OTHER') = ("component_id" IS NOT NULL)
);
ALTER TABLE "hr_owed" DROP CONSTRAINT IF EXISTS "hr_owed_plan_check";
ALTER TABLE "hr_owed" ADD CONSTRAINT "hr_owed_plan_check" CHECK ("monthly_cut" IS NULL OR ("monthly_cut" > 0 AND "monthly_cut" <= "amount" AND EXTRACT(DAY FROM "first_cut") = 1));
CREATE UNIQUE INDEX IF NOT EXISTS "hr_owed_company_id_key_key" ON "hr_owed"("company_id", "key");

-- Last, so that changes to companies wait as short as possible. A debt with a payment stays: NO ACTION, because all that belongs to a
-- company that is deleted goes together.
DO $$ BEGIN
  ALTER TABLE "hr_owed_payments"
    ADD CONSTRAINT "hr_owed_payments_owed_id_fkey" FOREIGN KEY ("owed_id") REFERENCES "hr_owed"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_owed_payments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
