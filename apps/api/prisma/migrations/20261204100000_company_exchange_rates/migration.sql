-- Company exchange rates and the stale-rate guard (accounting roadmap slice 6.1a).

CREATE TABLE IF NOT EXISTS "company_exchange_rates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "rate_date" DATE NOT NULL,
    "rate" DECIMAL(18,8) NOT NULL,
    "source" VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "company_exchange_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_exchange_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "company_exchange_rates_company_id_currency_rate_date_key" ON "company_exchange_rates"("company_id", "currency", "rate_date");

DO $$
BEGIN
  IF to_regclass('public.accounting_settings') IS NOT NULL THEN
    ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "stale_rate_days" INTEGER NOT NULL DEFAULT 3;
    ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "allow_stale_rates" BOOLEAN NOT NULL DEFAULT false;
  END IF;
END $$;

-- More of the currencies Indian businesses trade in, with their minor units.
INSERT INTO "currencies" ("code", "name", "decimals") VALUES
  ('AUD', 'Australian Dollar', 2),
  ('BDT', 'Bangladeshi Taka', 2),
  ('BHD', 'Bahraini Dinar', 3),
  ('CAD', 'Canadian Dollar', 2),
  ('CHF', 'Swiss Franc', 2),
  ('CNY', 'Chinese Yuan', 2),
  ('DKK', 'Danish Krone', 2),
  ('HKD', 'Hong Kong Dollar', 2),
  ('JPY', 'Japanese Yen', 0),
  ('KWD', 'Kuwaiti Dinar', 3),
  ('LKR', 'Sri Lankan Rupee', 2),
  ('MYR', 'Malaysian Ringgit', 2),
  ('NOK', 'Norwegian Krone', 2),
  ('NPR', 'Nepalese Rupee', 2),
  ('NZD', 'New Zealand Dollar', 2),
  ('OMR', 'Omani Rial', 3),
  ('QAR', 'Qatari Riyal', 2),
  ('SAR', 'Saudi Riyal', 2),
  ('SEK', 'Swedish Krona', 2),
  ('SGD', 'Singapore Dollar', 2),
  ('THB', 'Thai Baht', 2),
  ('ZAR', 'South African Rand', 2)
ON CONFLICT ("code") DO NOTHING;

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE company_exchange_rates ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_company_exchange_rates_company ON company_exchange_rates';
  EXECUTE format('CREATE POLICY rls_company_exchange_rates_company ON company_exchange_rates USING %s WITH CHECK %s', cond, cond);
  EXECUTE 'ALTER TABLE company_exchange_rates FORCE ROW LEVEL SECURITY';
END $$;
