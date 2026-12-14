-- Control Center release 13: money fixes.

-- 1. Admin step-up: the emailed code a platform admin can confirm with (its own purpose, so a phone-app step-up code
--    can never stand in for it, and a new phone-app code never cancels it).
ALTER TYPE "AuthChallengePurpose" ADD VALUE IF NOT EXISTS 'PLATFORM_STEP_UP_EMAIL';

-- 2. A credit note keeps the reason it was issued for.
ALTER TABLE "subscription_invoices" ADD COLUMN IF NOT EXISTS "reason" TEXT;

-- 3. Invoices and credit notes are tax records: deleting a company must not delete them with it.
ALTER TABLE "subscription_invoices" DROP CONSTRAINT IF EXISTS "subscription_invoices_company_id_fkey";
ALTER TABLE "subscription_invoices" ADD CONSTRAINT "subscription_invoices_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 4. Every change of an Enterprise customer's terms, and whom the notice went to.
CREATE TABLE "company_plan_override_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "change" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT NOT NULL,
    "changed_by_email" TEXT NOT NULL,
    "notice_sent_to" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "company_plan_override_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_plan_override_history_change_check" CHECK ("change" IN ('set', 'clear'))
);
CREATE INDEX "company_plan_override_history_company_id_created_at_idx" ON "company_plan_override_history" ("company_id", "created_at" DESC);
ALTER TABLE "company_plan_override_history" ADD CONSTRAINT "company_plan_override_history_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
BEGIN
  -- Like the override itself: the workspace may read its own history; only platform admins write it.
  EXECUTE 'ALTER TABLE company_plan_override_history ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_company_plan_override_history_company ON company_plan_override_history';
  EXECUTE format('CREATE POLICY rls_company_plan_override_history_company ON company_plan_override_history USING (%s OR company_id = %s) WITH CHECK (%s)', unscoped, company, unscoped);
  EXECUTE 'ALTER TABLE company_plan_override_history FORCE ROW LEVEL SECURITY';
END $$;
