-- Accounting roadmap slice 4.1a: GST masters.
--  * gst_registrations: the company's GSTINs (GST is per registration, not per
--    shop); shops.gst_registration_id says which one a shop sells under.
--    Backfilled from the GSTINs already on shops.
--  * item_tax_templates: GST rates as data (0.25%, 3%, 40%, …) with cess (ad
--    valorem and per unit); hsn_codes point at one.
--  * tax_categories, tax_templates (+items: the component and the account it
--    posts to), tax_rules: which template a document gets (in-state or
--    out-of-state, registered party or not, per registration or party state).

CREATE TABLE IF NOT EXISTS "gst_registrations" (
  "id"                UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"        UUID           NOT NULL,
  "gstin"             TEXT           NOT NULL,
  "state_code"        TEXT           NOT NULL,
  "legal_name"        TEXT,
  "trade_name"        TEXT,
  "registration_type" TEXT           NOT NULL DEFAULT 'REGULAR',
  "address"           TEXT,
  "is_default"        BOOLEAN        NOT NULL DEFAULT false,
  "is_active"         BOOLEAN        NOT NULL DEFAULT true,
  "created_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by"        UUID,
  "updated_by"        UUID,
  CONSTRAINT "gst_registrations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "gst_registrations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "gst_registrations_company_id_gstin_key" ON "gst_registrations"("company_id", "gstin");

ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "gst_registration_id" UUID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shops_gst_registration_id_fkey') THEN
    ALTER TABLE "shops" ADD CONSTRAINT "shops_gst_registration_id_fkey"
      FOREIGN KEY ("gst_registration_id") REFERENCES "gst_registrations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "shops_gst_registration_id_idx" ON "shops"("gst_registration_id");

CREATE TABLE IF NOT EXISTS "item_tax_templates" (
  "id"            UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"    UUID           NOT NULL,
  "name"          TEXT           NOT NULL,
  "gst_rate"      DECIMAL(7,4)   NOT NULL,
  "cess_rate"     DECIMAL(7,4)   NOT NULL DEFAULT 0,
  "cess_per_unit" DECIMAL(14,4)  NOT NULL DEFAULT 0,
  "is_active"     BOOLEAN        NOT NULL DEFAULT true,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "item_tax_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "item_tax_templates_rates_check" CHECK ("gst_rate" >= 0 AND "gst_rate" <= 100 AND "cess_rate" >= 0 AND "cess_rate" <= 400 AND "cess_per_unit" >= 0),
  CONSTRAINT "item_tax_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "item_tax_templates_company_id_name_key" ON "item_tax_templates"("company_id", "name");

CREATE TABLE IF NOT EXISTS "hsn_codes" (
  "id"                   UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"           UUID           NOT NULL,
  "code"                 TEXT           NOT NULL,
  "description"          TEXT,
  "item_tax_template_id" UUID,
  "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hsn_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hsn_codes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hsn_codes_item_tax_template_id_fkey" FOREIGN KEY ("item_tax_template_id") REFERENCES "item_tax_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hsn_codes_company_id_code_key" ON "hsn_codes"("company_id", "code");

CREATE TABLE IF NOT EXISTS "tax_categories" (
  "id"          UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"  UUID           NOT NULL,
  "name"        TEXT           NOT NULL,
  "description" TEXT,
  "is_active"   BOOLEAN        NOT NULL DEFAULT true,
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tax_categories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tax_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "tax_categories_company_id_name_key" ON "tax_categories"("company_id", "name");

CREATE TABLE IF NOT EXISTS "tax_templates" (
  "id"              UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"      UUID           NOT NULL,
  "name"            TEXT           NOT NULL,
  "kind"            TEXT           NOT NULL,
  "tax_category_id" UUID,
  "is_active"       BOOLEAN        NOT NULL DEFAULT true,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tax_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tax_templates_kind_check" CHECK ("kind" IN ('SALES', 'PURCHASE')),
  CONSTRAINT "tax_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tax_templates_tax_category_id_fkey" FOREIGN KEY ("tax_category_id") REFERENCES "tax_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "tax_templates_company_id_kind_name_key" ON "tax_templates"("company_id", "kind", "name");

CREATE TABLE IF NOT EXISTS "tax_template_items" (
  "id"          UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id"  UUID NOT NULL,
  "template_id" UUID NOT NULL,
  "component"   TEXT NOT NULL,
  "account_id"  UUID NOT NULL,
  CONSTRAINT "tax_template_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tax_template_items_component_check" CHECK ("component" IN ('CGST', 'SGST', 'IGST', 'CESS')),
  CONSTRAINT "tax_template_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tax_template_items_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tax_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tax_template_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "tax_template_items_template_id_component_key" ON "tax_template_items"("template_id", "component");

CREATE TABLE IF NOT EXISTS "tax_rules" (
  "id"                  UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"          UUID           NOT NULL,
  "kind"                TEXT           NOT NULL,
  "priority"            INTEGER        NOT NULL DEFAULT 100,
  "supply"              TEXT           NOT NULL DEFAULT 'ANY',
  "party_registered"    TEXT           NOT NULL DEFAULT 'ANY',
  "gst_registration_id" UUID,
  "party_state_code"    TEXT,
  "tax_category_id"     UUID,
  "tax_template_id"     UUID           NOT NULL,
  "is_active"           BOOLEAN        NOT NULL DEFAULT true,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tax_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tax_rules_kind_check" CHECK ("kind" IN ('SALES', 'PURCHASE')),
  CONSTRAINT "tax_rules_supply_check" CHECK ("supply" IN ('ANY', 'INTRA_STATE', 'INTER_STATE')),
  CONSTRAINT "tax_rules_party_registered_check" CHECK ("party_registered" IN ('ANY', 'REGISTERED', 'UNREGISTERED')),
  CONSTRAINT "tax_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tax_rules_gst_registration_id_fkey" FOREIGN KEY ("gst_registration_id") REFERENCES "gst_registrations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tax_rules_tax_category_id_fkey" FOREIGN KEY ("tax_category_id") REFERENCES "tax_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "tax_rules_tax_template_id_fkey" FOREIGN KEY ("tax_template_id") REFERENCES "tax_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "tax_rules_company_id_kind_priority_idx" ON "tax_rules"("company_id", "kind", "priority");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gst_registrations', 'item_tax_templates', 'hsn_codes', 'tax_categories', 'tax_templates', 'tax_template_items', 'tax_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Backfill: one registration per distinct GSTIN already on a company's shops, and
-- each such shop linked to it. Shops force row-level security, so the backfill
-- lifts it for its own statements and restores the setting after.
DO $$
DECLARE
  previous text := current_setting('app.allow_unscoped_access', true);
BEGIN
  PERFORM set_config('app.allow_unscoped_access', 'true', true);
  INSERT INTO "gst_registrations" ("company_id", "gstin", "state_code")
  SELECT DISTINCT s."company_id", upper(trim(s."tax_id")), substr(upper(trim(s."tax_id")), 1, 2)
  FROM "shops" s
  WHERE s."company_id" IS NOT NULL
    AND upper(trim(s."tax_id")) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
  ON CONFLICT ("company_id", "gstin") DO NOTHING;
  UPDATE "shops" s SET "gst_registration_id" = r."id"
  FROM "gst_registrations" r
  WHERE s."gst_registration_id" IS NULL AND r."company_id" = s."company_id" AND r."gstin" = upper(trim(s."tax_id"));
  -- The first registration of each company is its default.
  UPDATE "gst_registrations" r SET "is_default" = true
  WHERE r."id" IN (SELECT DISTINCT ON ("company_id") "id" FROM "gst_registrations" ORDER BY "company_id", "created_at", "gstin")
    AND NOT EXISTS (SELECT 1 FROM "gst_registrations" d WHERE d."company_id" = r."company_id" AND d."is_default");
  PERFORM set_config('app.allow_unscoped_access', coalesce(previous, ''), true);
END $$;
