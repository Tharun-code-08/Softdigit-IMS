-- Enterprise plan overrides (one row per workspace) and the "Talk to us" sales leads.

CREATE TABLE "company_plan_overrides" (
    "company_id" UUID NOT NULL,
    "label" TEXT,
    "max_users" INTEGER,
    "max_shops" INTEGER,
    "max_skus" INTEGER,
    "max_integrations" INTEGER,
    "agreed_yearly_paise" INTEGER,
    "notes" TEXT,
    "updated_by_email" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_plan_overrides_pkey" PRIMARY KEY ("company_id"),
    CONSTRAINT "company_plan_overrides_limits_check" CHECK (
        ("max_users" IS NULL OR "max_users" >= 1) AND ("max_shops" IS NULL OR "max_shops" >= 1)
        AND ("max_skus" IS NULL OR "max_skus" >= 1) AND ("max_integrations" IS NULL OR "max_integrations" >= 0)
    ),
    CONSTRAINT "company_plan_overrides_price_check" CHECK ("agreed_yearly_paise" IS NULL OR "agreed_yearly_paise" >= 100)
);

ALTER TABLE "company_plan_overrides" ADD CONSTRAINT "company_plan_overrides_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sales_leads" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "business_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "city" TEXT,
    "business_type" TEXT,
    "shops" INTEGER,
    "users" INTEGER,
    "current_software" TEXT,
    "message" TEXT,
    "preferred_call" TEXT,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "owner_email" TEXT,
    "follow_up_on" DATE,
    "status_changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_leads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sales_leads_status_check" CHECK ("status" IN ('new', 'contacted', 'demo_booked', 'quoted', 'won', 'lost')),
    CONSTRAINT "sales_leads_source_check" CHECK ("source" IN ('enterprise_card', 'demo_button', 'contact_page', 'pricing_page')),
    CONSTRAINT "sales_leads_counts_check" CHECK (("shops" IS NULL OR "shops" BETWEEN 0 AND 100000) AND ("users" IS NULL OR "users" BETWEEN 0 AND 100000))
);
CREATE INDEX "sales_leads_status_created_at_idx" ON "sales_leads"("status", "created_at");
CREATE INDEX "sales_leads_created_at_idx" ON "sales_leads"("created_at");

CREATE TABLE "sales_lead_notes" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "author_email" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_lead_notes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sales_lead_notes_lead_id_created_at_idx" ON "sales_lead_notes"("lead_id", "created_at");
ALTER TABLE "sales_lead_notes" ADD CONSTRAINT "sales_lead_notes_lead_id_fkey"
    FOREIGN KEY ("lead_id") REFERENCES "sales_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
BEGIN
  -- The workspace may read its own override (limits are shown to it); only platform admins write it.
  EXECUTE 'ALTER TABLE company_plan_overrides ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_company_plan_overrides_company ON company_plan_overrides';
  EXECUTE format('CREATE POLICY rls_company_plan_overrides_company ON company_plan_overrides USING (%s OR company_id = %s) WITH CHECK (%s)', unscoped, company, unscoped);
  EXECUTE 'ALTER TABLE company_plan_overrides FORCE ROW LEVEL SECURITY';

  -- Platform-only tables: only explicit system access sees them.
  EXECUTE 'ALTER TABLE sales_leads ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_sales_leads_company ON sales_leads';
  EXECUTE format('CREATE POLICY rls_sales_leads_company ON sales_leads USING (%s) WITH CHECK (%s)', unscoped, unscoped);
  EXECUTE 'ALTER TABLE sales_leads FORCE ROW LEVEL SECURITY';

  EXECUTE 'ALTER TABLE sales_lead_notes ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_sales_lead_notes_company ON sales_lead_notes';
  EXECUTE format('CREATE POLICY rls_sales_lead_notes_company ON sales_lead_notes USING (%s) WITH CHECK (%s)', unscoped, unscoped);
  EXECUTE 'ALTER TABLE sales_lead_notes FORCE ROW LEVEL SECURITY';
END $$;
