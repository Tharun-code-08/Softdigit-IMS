-- Accounting roadmap 2, slice 10.1c: a budget can be for one value of an accounting dimension (such as project P-1)
-- within its cost center. It is then checked against, and compared with, only the ledger lines carrying that value.
-- Both columns are set together or neither (the check below); the value must belong to the dimension.

ALTER TABLE "budgets" ADD COLUMN IF NOT EXISTS "dimension_id" UUID;
ALTER TABLE "budgets" ADD COLUMN IF NOT EXISTS "dimension_value_id" UUID;

DO $$ BEGIN
  ALTER TABLE "budgets" ADD CONSTRAINT "budgets_dimension_value_id_dimension_id_fkey"
    FOREIGN KEY ("dimension_value_id", "dimension_id") REFERENCES "accounting_dimension_values"("id", "dimension_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "budgets" ADD CONSTRAINT "budgets_dimension_pair_check"
    CHECK (("dimension_id" IS NULL) = ("dimension_value_id" IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "budgets_dimension_value_id_dimension_id_idx" ON "budgets"("dimension_value_id", "dimension_id");
