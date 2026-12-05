-- Platform Control Center, release 0: platform_audit_log becomes the canonical record of what platform admins did,
-- across every tenant. Until now it was never written; platform actions went only to each tenant's audit_logs, which
-- keep receiving their copy (the tenant's own view of actions taken on it).
--
-- Rows are written and read with system access only, and cannot be changed or deleted by the application: forced RLS
-- with SELECT and INSERT policies and no UPDATE or DELETE policy.
--
-- Rollback: DROP the two new indexes and the added columns, restore entity_id to UUID NOT NULL (only if every row has
-- a UUID entity_id), and DISABLE ROW LEVEL SECURITY. Backfilled rows are copies; audit_logs is not touched.

-- AlterTable (the temporary defaults cover any rows written by older code; the table is empty in every known deployment)
ALTER TABLE "platform_audit_log" ADD COLUMN     "admin_email" VARCHAR(320) NOT NULL DEFAULT '',
ADD COLUMN     "company_id" UUID,
ADD COLUMN     "outcome" VARCHAR(16) NOT NULL DEFAULT 'success',
ADD COLUMN     "platform_action" VARCHAR(64) NOT NULL DEFAULT 'legacy',
ADD COLUMN     "reason" VARCHAR(500),
ADD COLUMN     "record_code" VARCHAR(200),
ADD COLUMN     "request_id" VARCHAR(100),
ALTER COLUMN "entity_id" DROP NOT NULL,
ALTER COLUMN "entity_id" SET DATA TYPE VARCHAR(200);
ALTER TABLE "platform_audit_log" ALTER COLUMN "admin_email" DROP DEFAULT, ALTER COLUMN "platform_action" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "platform_audit_log_company_id_created_at_idx" ON "platform_audit_log"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_audit_log_platform_action_created_at_idx" ON "platform_audit_log"("platform_action", "created_at");

-- Backfill: platform actions recorded so far in tenants' audit_logs. audit_logs has forced RLS, so read unscoped.
SELECT set_config('app.allow_unscoped_access', 'true', true);
INSERT INTO "platform_audit_log" ("id", "user_id", "admin_email", "action", "platform_action", "company_id", "entity_type",
  "entity_id", "record_code", "reason", "old_values", "new_values", "request_id", "ip_address", "user_agent", "created_at")
SELECT a."id", a."user_id", COALESCE(LEFT(a."new_values"->>'adminEmail', 320), ''), a."action",
  LEFT(a."new_values"->>'platformAction', 64), a."company_id", COALESCE(a."entity_type", 'PlatformAdmin'),
  LEFT(a."entity_id", 200), LEFT(a."new_values"->>'recordCode', 200), LEFT(a."reason", 500), a."old_values", a."new_values",
  LEFT(a."request_id", 100), a."ip_address", a."user_agent", a."created_at"
FROM "audit_logs" a
JOIN "users" u ON u."id" = a."user_id"
WHERE a."new_values" ? 'platformAction'
ON CONFLICT ("id") DO NOTHING;
SELECT set_config('app.allow_unscoped_access', '', true);

ALTER TABLE "platform_audit_log" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_audit_log_read ON "platform_audit_log" FOR SELECT
  USING (current_setting('app.allow_unscoped_access', true) = 'true');
CREATE POLICY rls_platform_audit_log_insert ON "platform_audit_log" FOR INSERT
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_audit_log" FORCE ROW LEVEL SECURITY;
