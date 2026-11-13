-- Reconcile production with the repo's schema.
--
-- Production was baselined with some migrations recorded as applied before their
-- tables existed, so every `IF to_regclass(...) IS NOT NULL` block in them silently
-- did nothing (20260523141200_rls_phase1, 20260617100000_add_eway_bill_columns,
-- 20260703173000_audit_logs_drift_repair), and three migrations that exist only on
-- production (20260620000000, 20260725130000, 20260725140000) added objects the repo
-- never had. A read-only schema diff of production against the repo at 885b2624
-- (2026-11-13) found the differences fixed below.
--
-- Every step checks the current state first. On a database built from the repo's
-- migrations this whole migration changes nothing.

-- Several steps read tables with forced RLS (owner included).
SELECT set_config('app.allow_unscoped_access', 'true', false);

-- ─── Security ────────────────────────────────────────────────────────────────

-- S1. Legacy fail-open policies: `company_isolation` allowed every row whenever no
-- company was set (current_company_id() IS NULL). Permissive policies are OR-ed, so
-- they widened the repo's fail-closed policies on these tables. The fail-closed
-- migration (20261027100000) only rewrote the current_setting(...) IS NULL form.
DO $$
DECLARE
  p record;
BEGIN
  FOR p IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'company_isolation' LOOP
    EXECUTE format('DROP POLICY company_isolation ON %I', p.tablename);
  END LOOP;
END $$;

-- S2/S3. The repo's policies, exactly as a database built from the migrations has
-- them, where production lacked them (users, companies and the four document
-- headers) or had a weaker version (suppliers also showed rows with no company).
DROP POLICY IF EXISTS rls_companies_company ON companies;
CREATE POLICY rls_companies_company ON companies AS PERMISSIVE FOR ALL USING (((current_setting('app.allow_unscoped_access'::text, true) = 'true'::text) OR (id = (NULLIF(current_setting('app.current_company_id'::text, true), ''::text))::uuid)));
DROP POLICY IF EXISTS rls_gi_company ON goods_issue_header;
CREATE POLICY rls_gi_company ON goods_issue_header AS PERMISSIVE FOR ALL USING (((current_setting('app.allow_unscoped_access'::text, true) = 'true'::text) OR (EXISTS ( SELECT 1
   FROM shops s
  WHERE ((s.id = goods_issue_header.shop_id) AND (s.company_id = (NULLIF(current_setting('app.current_company_id'::text, true), ''::text))::uuid))))));
DROP POLICY IF EXISTS rls_gr_company ON goods_receipt_header;
CREATE POLICY rls_gr_company ON goods_receipt_header AS PERMISSIVE FOR ALL USING (((current_setting('app.allow_unscoped_access'::text, true) = 'true'::text) OR (EXISTS ( SELECT 1
   FROM shops s
  WHERE ((s.id = goods_receipt_header.shop_id) AND (s.company_id = (NULLIF(current_setting('app.current_company_id'::text, true), ''::text))::uuid))))));
DROP POLICY IF EXISTS rls_inv_company ON invoice_header;
CREATE POLICY rls_inv_company ON invoice_header AS PERMISSIVE FOR ALL USING (((current_setting('app.allow_unscoped_access'::text, true) = 'true'::text) OR (EXISTS ( SELECT 1
   FROM shops s
  WHERE ((s.id = invoice_header.shop_id) AND (s.company_id = (NULLIF(current_setting('app.current_company_id'::text, true), ''::text))::uuid))))));
DROP POLICY IF EXISTS rls_po_company ON purchase_order_header;
CREATE POLICY rls_po_company ON purchase_order_header AS PERMISSIVE FOR ALL USING (((current_setting('app.allow_unscoped_access'::text, true) = 'true'::text) OR (EXISTS ( SELECT 1
   FROM shops s
  WHERE ((s.id = purchase_order_header.shop_id) AND (s.company_id = (NULLIF(current_setting('app.current_company_id'::text, true), ''::text))::uuid))))));
DROP POLICY IF EXISTS rls_suppliers_company ON suppliers;
CREATE POLICY rls_suppliers_company ON suppliers AS PERMISSIVE FOR ALL USING (((current_setting('app.allow_unscoped_access'::text, true) = 'true'::text) OR (company_id = (NULLIF(current_setting('app.current_company_id'::text, true), ''::text))::uuid)));
DROP POLICY IF EXISTS rls_users_company ON users;
CREATE POLICY rls_users_company ON users AS PERMISSIVE FOR ALL USING (((current_setting('app.allow_unscoped_access'::text, true) = 'true'::text) OR (EXISTS ( SELECT 1
   FROM shops s
  WHERE ((s.id = users.shop_id) AND (s.company_id = (NULLIF(current_setting('app.current_company_id'::text, true), ''::text))::uuid))))));

ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies FORCE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

-- S4. Production-only tables holding tenant data (invoice PDF records and the
-- recipients they were emailed to), with no RLS. Same fail-closed form, by tenant_id.
DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR tenant_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['documents', 'invoice_email_logs'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', t);
      EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', t, cond);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

-- S5. Customer codes are unique per shop (customers_shop_id_customer_code_key). A
-- leftover global unique index stopped two tenants using the same code and told one
-- that the other's code exists.
DROP INDEX IF EXISTS customers_customer_code_key;

-- ─── Correctness ─────────────────────────────────────────────────────────────

-- C1. audit_logs.entity_id is text in the repo: entity ids aren't always UUIDs
-- (lifecycle mail logs "<company id>:<cycle>"), so a uuid column rejected those writes.
DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'entity_id') = 'uuid' THEN
    ALTER TABLE audit_logs ALTER COLUMN entity_id TYPE text USING entity_id::text;
  END IF;
END $$;

-- C2. audit_logs.severity is the AuditSeverity enum in the repo; Prisma casts values to
-- it. Refuse rather than lose data if any stored value isn't one of its labels.
DO $$
DECLARE
  bad bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AuditSeverity') THEN
    CREATE TYPE "AuditSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
  END IF;
  IF (SELECT udt_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'severity') <> 'AuditSeverity' THEN
    SELECT count(*) INTO bad FROM audit_logs
    WHERE severity IS NOT NULL AND severity::text NOT IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
    IF bad > 0 THEN
      RAISE EXCEPTION 'reconcile refused: % audit_logs rows have a severity outside LOW/MEDIUM/HIGH/CRITICAL', bad;
    END IF;
    ALTER TABLE audit_logs ALTER COLUMN severity TYPE "AuditSeverity" USING severity::text::"AuditSeverity";
  END IF;
END $$;

-- C3. E-way enum labels the app can write but production's enums lacked.
ALTER TYPE "EwayDocumentType" ADD VALUE IF NOT EXISTS 'DEBIT_NOTE' AFTER 'BILL_OF_SUPPLY';
ALTER TYPE "EwayTransactionType" ADD VALUE IF NOT EXISTS 'AMENDMENT' AFTER 'REGULAR';
ALTER TYPE "EwayTransactionType" ADD VALUE IF NOT EXISTS 'REVERSAL' AFTER 'AMENDMENT';
ALTER TYPE "EwayVehicleType" ADD VALUE IF NOT EXISTS 'ODD_EVEN' AFTER 'REGULAR';
ALTER TYPE "EwayVehicleType" ADD VALUE IF NOT EXISTS 'EXEMPTED' AFTER 'ODD_EVEN';

-- C4. eway_bills columns the app selects, and timestamps with time zone. Prisma writes
-- DateTime values to timestamp columns as UTC, so convert them as UTC.
ALTER TABLE eway_bills ADD COLUMN IF NOT EXISTS from_address text;
ALTER TABLE eway_bills ADD COLUMN IF NOT EXISTS to_address text;
ALTER TABLE eway_bills ADD COLUMN IF NOT EXISTS hsn_summary jsonb;
DO $$
DECLARE
  c text;
BEGIN
  FOREACH c IN ARRAY ARRAY['cancelled_at', 'created_at', 'generated_at', 'updated_at', 'valid_upto'] LOOP
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'eway_bills' AND column_name = c) = 'timestamp without time zone' THEN
      EXECUTE format('ALTER TABLE eway_bills ALTER COLUMN %1$I TYPE timestamptz(6) USING %1$I AT TIME ZONE ''UTC''', c);
    END IF;
  END LOOP;
END $$;
ALTER TABLE eway_bills ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE eway_bills ALTER COLUMN updated_at DROP DEFAULT;

-- C5. audit_logs indexes the repo has and production lacked.
CREATE INDEX IF NOT EXISTS audit_logs_reason_created_at_idx ON audit_logs (reason, created_at);
CREATE INDEX IF NOT EXISTS audit_logs_request_id_idx ON audit_logs (request_id);

SELECT set_config('app.allow_unscoped_access', '', false);
