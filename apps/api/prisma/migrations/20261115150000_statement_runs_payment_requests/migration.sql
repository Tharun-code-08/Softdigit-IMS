-- Accounting roadmap slice 3.4b: statement runs and payment requests.
--  * statement_runs (+items): customer statements for a period, made and emailed
--    in one go, with what happened for each customer.
--  * payment_requests: an email asking a customer to pay an invoice (all of it or
--    part); it counts as paid once the invoice is.

CREATE TABLE IF NOT EXISTS "statement_runs" (
  "id"          UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"  UUID           NOT NULL,
  "period_from" DATE           NOT NULL,
  "period_to"   DATE           NOT NULL,
  "sent"        INTEGER        NOT NULL DEFAULT 0,
  "skipped"     INTEGER        NOT NULL DEFAULT 0,
  "failed"      INTEGER        NOT NULL DEFAULT 0,
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by"  UUID,
  CONSTRAINT "statement_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "statement_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "statement_runs_company_id_created_at_idx" ON "statement_runs"("company_id", "created_at");

CREATE TABLE IF NOT EXISTS "statement_run_items" (
  "id"              UUID          NOT NULL DEFAULT gen_random_uuid(),
  "company_id"      UUID          NOT NULL,
  "run_id"          UUID          NOT NULL,
  "customer_id"     UUID          NOT NULL,
  "closing_balance" DECIMAL(14,2) NOT NULL,
  "recipient"       TEXT,
  "status"          TEXT          NOT NULL,
  "detail"          TEXT,
  CONSTRAINT "statement_run_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "statement_run_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "statement_run_items_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "statement_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "statement_run_items_run_id_idx" ON "statement_run_items"("run_id");

CREATE TABLE IF NOT EXISTS "payment_requests" (
  "id"           UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"   UUID           NOT NULL,
  "invoice_id"   UUID           NOT NULL,
  "amount"       DECIMAL(14,2)  NOT NULL,
  "recipient"    TEXT           NOT NULL,
  "message"      TEXT,
  "status"       TEXT           NOT NULL DEFAULT 'OPEN',
  "sent_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelled_at" TIMESTAMPTZ(6),
  "created_by"   UUID,
  CONSTRAINT "payment_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_requests_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "payment_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payment_requests_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoice_header"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "payment_requests_company_id_sent_at_idx" ON "payment_requests"("company_id", "sent_at");
CREATE INDEX IF NOT EXISTS "payment_requests_invoice_id_idx" ON "payment_requests"("invoice_id");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['statement_runs', 'statement_run_items', 'payment_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
