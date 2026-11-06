-- E17 (#195): tenant secret vault. Envelope-encrypted integration credentials.
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SECRET_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SECRET_ROTATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SECRET_DELETED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SECRET_ACCESSED';

CREATE TABLE "tenant_secrets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "kek_id" TEXT NOT NULL,
  "wrapped_key" TEXT NOT NULL,
  "ciphertext" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "last_used_at" TIMESTAMPTZ(6),
  "created_by" UUID,
  "updated_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "tenant_secrets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tenant_secrets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tenant_secrets_company_id_name_key" ON "tenant_secrets"("company_id", "name");

-- Tenant data: same fail-closed policy as the other company tables (#238).
ALTER TABLE "tenant_secrets" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_tenant_secrets_company ON "tenant_secrets"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "tenant_secrets" FORCE ROW LEVEL SECURITY;
