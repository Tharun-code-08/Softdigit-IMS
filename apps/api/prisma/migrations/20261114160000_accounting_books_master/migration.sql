-- Accounting books master data (accounting roadmap slice 1.2): settings, chart
-- of accounts, fiscal years with monthly periods, and cost centers. New tables
-- only; nothing existing changes. Every table is company-owned with forced,
-- fail-closed row-level security.

-- CreateEnum
CREATE TYPE "AccountingBooksStatus" AS ENUM ('SETTING_UP', 'ACTIVE');

-- CreateEnum
CREATE TYPE "GlRootType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "GlAccountType" AS ENUM ('BANK', 'CASH', 'RECEIVABLE', 'PAYABLE', 'STOCK', 'STOCK_RECEIVED_NOT_BILLED', 'STOCK_ADJUSTMENT', 'COST_OF_GOODS_SOLD', 'EXPENSES_INCLUDED_IN_VALUATION', 'TAX', 'ROUND_OFF', 'TEMPORARY', 'FIXED_ASSET', 'ACCUMULATED_DEPRECIATION', 'DEPRECIATION', 'CAPITAL_WORK_IN_PROGRESS', 'ASSET_RECEIVED_NOT_BILLED', 'CHARGEABLE', 'INCOME_ACCOUNT', 'EXPENSE_ACCOUNT', 'EQUITY');

-- CreateEnum
CREATE TYPE "AccountingPeriodStatus" AS ENUM ('OPEN', 'LOCKED', 'CLOSED');

-- CreateTable
CREATE TABLE "accounting_settings" (
    "company_id" UUID NOT NULL,
    "status" "AccountingBooksStatus" NOT NULL DEFAULT 'SETTING_UP',
    "chart_template" TEXT,
    "base_currency" TEXT NOT NULL DEFAULT 'INR',
    "fiscal_year_start_month" INTEGER NOT NULL DEFAULT 4,
    "books_start_date" DATE,
    "activated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "accounting_settings_pkey" PRIMARY KEY ("company_id")
);

-- CreateTable
CREATE TABLE "gl_accounts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "root_type" "GlRootType" NOT NULL,
    "account_type" "GlAccountType",
    "is_group" BOOLEAN NOT NULL DEFAULT false,
    "currency" TEXT,
    "is_frozen" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "template_key" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "gl_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fiscal_years" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "is_closed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "fiscal_years_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_periods" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "fiscal_year_id" UUID NOT NULL,
    "period_number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "AccountingPeriodStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "accounting_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_centers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "is_group" BOOLEAN NOT NULL DEFAULT false,
    "shop_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "cost_centers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gl_accounts_company_id_parent_id_idx" ON "gl_accounts"("company_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "gl_accounts_company_id_code_key" ON "gl_accounts"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "gl_accounts_company_id_template_key_key" ON "gl_accounts"("company_id", "template_key");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_years_company_id_label_key" ON "fiscal_years"("company_id", "label");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_years_company_id_start_date_key" ON "fiscal_years"("company_id", "start_date");

-- CreateIndex
CREATE INDEX "accounting_periods_company_id_start_date_idx" ON "accounting_periods"("company_id", "start_date");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_periods_fiscal_year_id_period_number_key" ON "accounting_periods"("fiscal_year_id", "period_number");

-- CreateIndex
CREATE INDEX "cost_centers_company_id_parent_id_idx" ON "cost_centers"("company_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "cost_centers_company_id_code_key" ON "cost_centers"("company_id", "code");

-- AddForeignKey
ALTER TABLE "accounting_settings" ADD CONSTRAINT "accounting_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fiscal_years" ADD CONSTRAINT "fiscal_years_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_fiscal_year_id_fkey" FOREIGN KEY ("fiscal_year_id") REFERENCES "fiscal_years"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "cost_centers"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Integrity the application relies on.
ALTER TABLE "fiscal_years" ADD CONSTRAINT "fiscal_years_dates_check" CHECK ("end_date" > "start_date");
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_dates_check" CHECK ("end_date" >= "start_date");
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_number_check" CHECK ("period_number" BETWEEN 1 AND 12);
ALTER TABLE "accounting_settings" ADD CONSTRAINT "accounting_settings_fy_month_check" CHECK ("fiscal_year_start_month" BETWEEN 1 AND 12);
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_code_check" CHECK (length(btrim("code")) > 0);
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_not_own_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_not_own_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'accounting_settings',
    'gl_accounts',
    'fiscal_years',
    'accounting_periods',
    'cost_centers'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
