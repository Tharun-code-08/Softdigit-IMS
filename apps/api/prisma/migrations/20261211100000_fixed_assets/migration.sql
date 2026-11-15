-- Fixed assets (accounting roadmap slice 7.1a): asset categories (their accounts, method, life and residual value), the
-- asset register, and each asset's depreciation month by month, posted by a nightly job. Depreciation in the books
-- follows the Companies Act (useful life and residual value); Income Tax depreciation is a report only (7.1b).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DepreciationMethod') THEN
    CREATE TYPE "DepreciationMethod" AS ENUM ('STRAIGHT_LINE', 'WRITTEN_DOWN_VALUE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FixedAssetStatus') THEN
    CREATE TYPE "FixedAssetStatus" AS ENUM ('DRAFT', 'ACTIVE', 'FULLY_DEPRECIATED', 'DISPOSED', 'CANCELLED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AssetDepreciationStatus') THEN
    CREATE TYPE "AssetDepreciationStatus" AS ENUM ('PENDING', 'POSTED', 'CANCELLED', 'REVERSED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "asset_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "asset_account_id" UUID NOT NULL,
    "accumulated_depreciation_account_id" UUID NOT NULL,
    "depreciation_account_id" UUID NOT NULL,
    "method" "DepreciationMethod" NOT NULL DEFAULT 'STRAIGHT_LINE',
    "useful_life_months" INTEGER NOT NULL,
    "residual_percent" DECIMAL(5,2) NOT NULL DEFAULT 5,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "asset_categories_asset_account_id_fkey" FOREIGN KEY ("asset_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "asset_categories_accumulated_depreciation_account_id_fkey" FOREIGN KEY ("accumulated_depreciation_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "asset_categories_depreciation_account_id_fkey" FOREIGN KEY ("depreciation_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_categories_company_id_name_key" ON "asset_categories"("company_id", "name");

CREATE TABLE IF NOT EXISTS "fixed_assets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "asset_number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "purchase_date" DATE NOT NULL,
    "gross_cost" DECIMAL(16,2) NOT NULL,
    "residual_value" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "method" "DepreciationMethod" NOT NULL,
    "useful_life_months" INTEGER NOT NULL,
    "depreciation_start_date" DATE NOT NULL,
    "opening_accumulated_depreciation" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "accumulated_depreciation" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "supplier_bill_item_id" UUID,
    "status" "FixedAssetStatus" NOT NULL DEFAULT 'DRAFT',
    "remarks" TEXT,
    "activated_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "fixed_assets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fixed_assets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "fixed_assets_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "asset_categories"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "fixed_assets_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "fixed_assets_supplier_bill_item_id_fkey" FOREIGN KEY ("supplier_bill_item_id") REFERENCES "supplier_bill_items"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "fixed_assets_company_id_asset_number_key" ON "fixed_assets"("company_id", "asset_number");
CREATE INDEX IF NOT EXISTS "fixed_assets_company_id_status_idx" ON "fixed_assets"("company_id", "status");
CREATE INDEX IF NOT EXISTS "fixed_assets_category_id_idx" ON "fixed_assets"("category_id");

CREATE TABLE IF NOT EXISTS "asset_depreciation_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "asset_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "status" "AssetDepreciationStatus" NOT NULL DEFAULT 'PENDING',
    "voucher_id" UUID,
    "posted_at" TIMESTAMPTZ(6),
    "note" VARCHAR(500),
    CONSTRAINT "asset_depreciation_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_depreciation_lines_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fixed_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "asset_depreciation_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_depreciation_lines_asset_id_period_start_key" ON "asset_depreciation_lines"("asset_id", "period_start");
CREATE INDEX IF NOT EXISTS "asset_depreciation_lines_company_id_status_period_end_idx" ON "asset_depreciation_lines"("company_id", "status", "period_end");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asset_categories', 'fixed_assets', 'asset_depreciation_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
