-- Budgets (accounting roadmap slice 6.5): a cost center's budget for a fiscal year, an amount per expense account,
-- spread over the months evenly or by a monthly distribution, checked when expenses are posted (stop, warn or ignore,
-- for the year and for the year to the end of the posting's month).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BudgetAction') THEN
    CREATE TYPE "BudgetAction" AS ENUM ('STOP', 'WARN', 'IGNORE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BudgetStatus') THEN
    CREATE TYPE "BudgetStatus" AS ENUM ('DRAFT', 'ACTIVE', 'CANCELLED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "monthly_distributions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "monthly_distributions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "monthly_distributions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_distributions_company_id_name_key" ON "monthly_distributions"("company_id", "name");

CREATE TABLE IF NOT EXISTS "monthly_distribution_months" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "distribution_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "month" INTEGER NOT NULL,
    "percent" DECIMAL(7,4) NOT NULL,
    CONSTRAINT "monthly_distribution_months_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "monthly_distribution_months_distribution_id_fkey" FOREIGN KEY ("distribution_id") REFERENCES "monthly_distributions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "monthly_distribution_months_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_distribution_months_distribution_id_month_key" ON "monthly_distribution_months"("distribution_id", "month");

CREATE TABLE IF NOT EXISTS "budgets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "fiscal_year_id" UUID NOT NULL,
    "cost_center_id" UUID NOT NULL,
    "monthly_distribution_id" UUID,
    "annual_action" "BudgetAction" NOT NULL DEFAULT 'STOP',
    "monthly_action" "BudgetAction" NOT NULL DEFAULT 'WARN',
    "status" "BudgetStatus" NOT NULL DEFAULT 'DRAFT',
    "live_key" TEXT,
    "remarks" TEXT,
    "activated_at" TIMESTAMPTZ(6),
    "activated_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "budgets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "budgets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "budgets_fiscal_year_id_fkey" FOREIGN KEY ("fiscal_year_id") REFERENCES "fiscal_years"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "budgets_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "cost_centers"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    -- A distribution only cancelled budgets still name can be deleted (the API refuses while a live one uses it).
    CONSTRAINT "budgets_monthly_distribution_id_fkey" FOREIGN KEY ("monthly_distribution_id") REFERENCES "monthly_distributions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
-- One live (draft or active) budget per cost center and fiscal year; a cancelled one frees its key.
CREATE UNIQUE INDEX IF NOT EXISTS "budgets_live_key_key" ON "budgets"("live_key");
CREATE INDEX IF NOT EXISTS "budgets_company_id_fiscal_year_id_status_idx" ON "budgets"("company_id", "fiscal_year_id", "status");

CREATE TABLE IF NOT EXISTS "budget_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "budget_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    CONSTRAINT "budget_accounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "budget_accounts_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "budget_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "budget_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "budget_accounts_budget_id_account_id_key" ON "budget_accounts"("budget_id", "account_id");
CREATE INDEX IF NOT EXISTS "budget_accounts_company_id_account_id_idx" ON "budget_accounts"("company_id", "account_id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['monthly_distributions', 'monthly_distribution_months', 'budgets', 'budget_accounts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
