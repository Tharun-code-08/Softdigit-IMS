-- Product categories move from each browser's localStorage to the company (UI audit follow-up).
-- One list per company, shared by every admin and device. A deleted category is kept (deleted_at), so a
-- company that removed every category is not handed the starter list again, and so it can be added back.
-- Products keep their category as text (products.category), so nothing else changes.

CREATE TABLE IF NOT EXISTS "product_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "code" VARCHAR(12) NOT NULL,
    "sku_prefix" VARCHAR(8) NOT NULL,
    "description" VARCHAR(200),
    -- Default HSN for products in this category: 4, 6 or 8 digits.
    "default_hsn_code" VARCHAR(8),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "product_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "product_categories_company_id_idx" ON "product_categories"("company_id");
-- Names and codes are unique per company among the categories in use, ignoring case.
CREATE UNIQUE INDEX IF NOT EXISTS "product_categories_company_name_live_key"
  ON "product_categories"("company_id", lower("name")) WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "product_categories_company_code_live_key"
  ON "product_categories"("company_id", upper("code")) WHERE "deleted_at" IS NULL;

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE product_categories ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_product_categories_company ON product_categories';
  EXECUTE format('CREATE POLICY rls_product_categories_company ON product_categories USING %s WITH CHECK %s', cond, cond);
  EXECUTE 'ALTER TABLE product_categories FORCE ROW LEVEL SECURITY';
END $$;
