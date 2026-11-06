-- E23 / #201: tenant regional policy is separate from personal presentation preferences.
CREATE TABLE "tenant_regional_settings" (
  "company_id" UUID NOT NULL,
  "locale" TEXT NOT NULL DEFAULT 'en-IN',
  "time_zone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  "accounting_currency" TEXT NOT NULL DEFAULT 'INR',
  "date_style" TEXT NOT NULL DEFAULT 'medium',
  "number_style" TEXT NOT NULL DEFAULT 'decimal',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "tenant_regional_settings_pkey" PRIMARY KEY ("company_id"),
  CONSTRAINT "tenant_regional_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tenant_regional_settings_currency_code" CHECK ("accounting_currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "tenant_regional_settings_date_style" CHECK ("date_style" IN ('short', 'medium', 'long', 'full')),
  CONSTRAINT "tenant_regional_settings_number_style" CHECK ("number_style" IN ('decimal', 'percent'))
);

ALTER TABLE "tenant_regional_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_regional_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_tenant_regional_settings_company ON "tenant_regional_settings"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
