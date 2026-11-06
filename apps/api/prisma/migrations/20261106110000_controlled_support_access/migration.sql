-- E25 / #203: purpose-bound, tenant-approved support access.
CREATE TYPE "SupportSessionStatus" AS ENUM (
  'REQUESTED', 'PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'EXPIRED', 'REVOKED', 'REJECTED'
);

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SUPPORT_SESSION_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SUPPORT_SESSION_APPROVED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SUPPORT_SESSION_ACTIVATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SUPPORT_SESSION_REVOKED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SUPPORT_SESSION_EXPIRED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SUPPORT_SESSION_REJECTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SUPPORT_ACTION';

CREATE TABLE "support_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "operator_id" UUID NOT NULL,
  "status" "SupportSessionStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "justification" TEXT NOT NULL,
  "requested_permissions" JSONB NOT NULL,
  "requested_resources" JSONB NOT NULL,
  "granted_permissions" JSONB,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "approved_at" TIMESTAMPTZ(6),
  "approved_by_id" UUID,
  "activated_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "revoked_by_id" UUID,
  "revocation_reason" TEXT,
  "rejected_at" TIMESTAMPTZ(6),
  "rejection_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "support_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "support_sessions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "support_sessions_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "support_sessions_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "support_sessions_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "support_sessions_valid_window" CHECK ("starts_at" < "expires_at")
);

CREATE INDEX "support_sessions_company_id_status_expires_at_idx" ON "support_sessions"("company_id", "status", "expires_at");
CREATE INDEX "support_sessions_operator_id_status_expires_at_idx" ON "support_sessions"("operator_id", "status", "expires_at");

CREATE TABLE "support_session_actions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "support_session_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "actor_id" UUID,
  "action" TEXT NOT NULL,
  "resource_type" TEXT,
  "resource_id" TEXT,
  "source_ip" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "support_session_actions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "support_session_actions_session_id_fkey" FOREIGN KEY ("support_session_id") REFERENCES "support_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "support_session_actions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "support_session_actions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "support_session_actions_support_session_id_created_at_idx" ON "support_session_actions"("support_session_id", "created_at");
CREATE INDEX "support_session_actions_company_id_created_at_idx" ON "support_session_actions"("company_id", "created_at");

-- Both tables fail closed to the tenant, except when the platform service is
-- explicitly executing a lifecycle operation with system access.
ALTER TABLE "support_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_support_sessions_company ON "support_sessions"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
    OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
    OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);

ALTER TABLE "support_session_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_session_actions" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_support_session_actions_company ON "support_session_actions"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
    OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
    OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
