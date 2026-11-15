-- Deferred revenue and expense (accounting roadmap slice 6.4a): a document line for a service over a period (an annual
-- maintenance contract, a subscription) is booked to Deferred Revenue (or Deferred Expense) and recognized month by
-- month over its service period.

ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS service_start_date DATE;
ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS service_end_date DATE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DeferredKind') THEN
    CREATE TYPE "DeferredKind" AS ENUM ('REVENUE', 'EXPENSE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DeferredScheduleStatus') THEN
    CREATE TYPE "DeferredScheduleStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'CANCELLED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DeferredLineStatus') THEN
    CREATE TYPE "DeferredLineStatus" AS ENUM ('PENDING', 'POSTED', 'CANCELLED', 'REVERSED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "deferred_schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "kind" "DeferredKind" NOT NULL,
    "document_type" "PaymentAllocationDocType" NOT NULL,
    "document_id" UUID NOT NULL,
    "document_number" TEXT NOT NULL,
    "item_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "recognize_account_id" UUID NOT NULL,
    "deferred_account_id" UUID NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "DeferredScheduleStatus" NOT NULL DEFAULT 'ACTIVE',
    "recognized_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    CONSTRAINT "deferred_schedules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "deferred_schedules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "deferred_schedules_recognize_account_id_fkey" FOREIGN KEY ("recognize_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "deferred_schedules_deferred_account_id_fkey" FOREIGN KEY ("deferred_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "deferred_schedules_item_id_key" ON "deferred_schedules"("item_id");
CREATE INDEX IF NOT EXISTS "deferred_schedules_company_id_status_idx" ON "deferred_schedules"("company_id", "status");
CREATE INDEX IF NOT EXISTS "deferred_schedules_document_id_idx" ON "deferred_schedules"("document_id");

CREATE TABLE IF NOT EXISTS "deferred_schedule_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "schedule_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "status" "DeferredLineStatus" NOT NULL DEFAULT 'PENDING',
    "voucher_id" UUID,
    "posted_at" TIMESTAMPTZ(6),
    "note" VARCHAR(500),
    CONSTRAINT "deferred_schedule_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "deferred_schedule_lines_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "deferred_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "deferred_schedule_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "deferred_schedule_lines_schedule_id_period_start_key" ON "deferred_schedule_lines"("schedule_id", "period_start");
CREATE INDEX IF NOT EXISTS "deferred_schedule_lines_company_id_status_period_end_idx" ON "deferred_schedule_lines"("company_id", "status", "period_end");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['deferred_schedules', 'deferred_schedule_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- A posted invoice keeps its lines' service periods: its schedule was built from them.
DROP TRIGGER IF EXISTS invoice_items_posted_guard ON invoice_items;
CREATE TRIGGER invoice_items_posted_guard BEFORE UPDATE OR DELETE ON invoice_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{invoice_id,product_id,quantity,unit_price,discount_amount,gst_rate,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value,service_start_date,service_end_date}', 'invoice_id');
