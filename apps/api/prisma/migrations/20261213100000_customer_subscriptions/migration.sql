-- Customer subscriptions (accounting roadmap slice 7.2): billing plans (a price per day, week, month, quarter, half-year
-- or year) and customers' subscriptions to them, invoiced period by period by a nightly job. These are the tenant's
-- own customers' subscriptions; they have nothing to do with the tenant's plan for this software.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CustomerSubscriptionStatus') THEN
    CREATE TYPE "CustomerSubscriptionStatus" AS ENUM ('ACTIVE', 'PAUSED', 'CANCELLED', 'ENDED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CustomerSubscriptionPeriodStatus') THEN
    CREATE TYPE "CustomerSubscriptionPeriodStatus" AS ENUM ('INVOICED', 'FAILED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "billing_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price" DECIMAL(14,2) NOT NULL,
    "frequency" "RecurringFrequency" NOT NULL,
    "gst_rate" DECIMAL(5,2),
    "hsn_code" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "billing_plans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "billing_plans_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "billing_plans_company_id_name_key" ON "billing_plans"("company_id", "name");

CREATE TABLE IF NOT EXISTS "customer_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "subscription_number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "frequency" "RecurringFrequency" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "bill_in_advance" BOOLEAN NOT NULL DEFAULT true,
    "spread_revenue" BOOLEAN NOT NULL DEFAULT false,
    "payment_terms_template_id" UUID,
    "status" "CustomerSubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "next_period_start" DATE,
    "remarks" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "customer_subscriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "customer_subscriptions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "customer_subscriptions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "customer_subscriptions_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "customer_subscriptions_payment_terms_template_id_fkey" FOREIGN KEY ("payment_terms_template_id") REFERENCES "payment_terms_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "customer_subscriptions_company_id_subscription_number_key" ON "customer_subscriptions"("company_id", "subscription_number");
CREATE INDEX IF NOT EXISTS "customer_subscriptions_company_id_status_next_period_start_idx" ON "customer_subscriptions"("company_id", "status", "next_period_start");
CREATE INDEX IF NOT EXISTS "customer_subscriptions_customer_id_idx" ON "customer_subscriptions"("customer_id");

CREATE TABLE IF NOT EXISTS "customer_subscription_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subscription_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "plan_id" UUID NOT NULL,
    "description" TEXT,
    "quantity" DECIMAL(12,3) NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(14,2),
    CONSTRAINT "customer_subscription_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "customer_subscription_items_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "customer_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "customer_subscription_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "customer_subscription_items_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "billing_plans"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "customer_subscription_items_subscription_id_line_no_key" ON "customer_subscription_items"("subscription_id", "line_no");

CREATE TABLE IF NOT EXISTS "customer_subscription_periods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subscription_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" "CustomerSubscriptionPeriodStatus" NOT NULL,
    "invoice_id" UUID,
    "amount" DECIMAL(14,2),
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "customer_subscription_periods_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "customer_subscription_periods_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "customer_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "customer_subscription_periods_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "customer_subscription_periods_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoice_header"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
-- Each period of a subscription is invoiced once, however many runs reach it.
CREATE UNIQUE INDEX IF NOT EXISTS "customer_subscription_periods_subscription_id_period_start_key" ON "customer_subscription_periods"("subscription_id", "period_start");
CREATE INDEX IF NOT EXISTS "customer_subscription_periods_invoice_id_idx" ON "customer_subscription_periods"("invoice_id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['billing_plans', 'customer_subscriptions', 'customer_subscription_items', 'customer_subscription_periods'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
