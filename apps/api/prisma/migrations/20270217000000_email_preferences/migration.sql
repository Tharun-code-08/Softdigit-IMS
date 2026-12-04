-- Email plan slice 7: product-tip preference per person, and the platform's own suppression list.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "product_tips_opt_in" BOOLEAN;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "product_tips_updated_at" TIMESTAMPTZ(6);

CREATE TABLE IF NOT EXISTS "email_suppressions" (
    "email" TEXT NOT NULL,
    "reason" VARCHAR(20) NOT NULL,
    "detail" VARCHAR(300),
    "provider_message_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "email_suppressions_pkey" PRIMARY KEY ("email")
);

-- Platform data with no tenant: only explicit system access sees it (same fail-closed form as #238).
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
BEGIN
  EXECUTE 'ALTER TABLE "email_suppressions" ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_email_suppressions_company ON "email_suppressions"';
  EXECUTE format('CREATE POLICY rls_email_suppressions_company ON "email_suppressions" USING (%1$s) WITH CHECK (%1$s)', unscoped);
  EXECUTE 'ALTER TABLE "email_suppressions" FORCE ROW LEVEL SECURITY';
END $$;
