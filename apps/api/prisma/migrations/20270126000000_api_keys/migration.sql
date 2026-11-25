-- B6.2a: tenant API keys. A new table with forced row-level security per company, and two audit actions. A key is
-- stored only as a SHA-256 hash (plus a visible prefix); the key itself is shown once, when it is created. Nothing
-- else changes, and no request authenticates with a key unless the company switches the api-access module on.
-- Backup: none needed (a new table and two enum values only).
-- Rollback: DROP TABLE api_keys; (every key stops working). The two AuditAction values stay (Postgres cannot drop
-- enum values); audit rows already written with them remain readable.

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'API_KEY_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'API_KEY_REVOKED';

-- CreateTable
CREATE TABLE "api_keys" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "permissions" TEXT[],
    "created_by_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "last_used_at" TIMESTAMPTZ(6),
    "last_used_ip" TEXT,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_prefix_key" ON "api_keys"("prefix");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");

-- CreateIndex
CREATE INDEX "api_keys_company_id_revoked_at_idx" ON "api_keys"("company_id", "revoked_at");

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_api_keys_company ON "api_keys"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "api_keys" FORCE ROW LEVEL SECURITY;
