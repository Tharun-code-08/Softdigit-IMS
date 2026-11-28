-- Mail plan slice 2: a workspace's address on the platform's mail domain
-- (name@WORKSPACE_MAIL_DOMAIN), sent through the platform's mail provider.
-- Names are unique across every workspace and never reused: a released row keeps its
-- name, and deleting a company leaves the row (company_id becomes NULL).
-- Backup: none needed (one new table and one new enum).
-- Rollback:
--   DROP TABLE IF EXISTS workspace_mail_addresses;
--   DROP TYPE IF EXISTS "WorkspaceMailStatus";

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "WorkspaceMailStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'RELEASED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "workspace_mail_addresses" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "company_id" UUID,
    "display_name" TEXT NOT NULL,
    "forward_to_email" TEXT NOT NULL,
    "status" "WorkspaceMailStatus" NOT NULL DEFAULT 'ACTIVE',
    "use_for_sending" BOOLEAN NOT NULL DEFAULT true,
    "suspended_reason" TEXT,
    "claimed_by_id" UUID,
    "released_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workspace_mail_addresses_pkey" PRIMARY KEY ("id"),
    -- The name is stored lowercase, so the unique index is the whole rule.
    CONSTRAINT "workspace_mail_addresses_name_lowercase" CHECK ("name" = lower("name"))
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_mail_addresses_name_key" ON "workspace_mail_addresses"("name");
CREATE INDEX IF NOT EXISTS "workspace_mail_addresses_company_id_idx" ON "workspace_mail_addresses"("company_id");
-- One live address per workspace (a released one does not count).
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_mail_addresses_one_live_per_company"
  ON "workspace_mail_addresses"("company_id") WHERE "status" <> 'RELEASED';

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "workspace_mail_addresses" ADD CONSTRAINT "workspace_mail_addresses_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Row-level security, fail-closed like the other tenant tables: a row is visible or
-- writable only inside its own company's context, or with explicit system access. The
-- unique index on the name still applies across every company, so a taken name is refused
-- without one workspace being able to read another's row.
ALTER TABLE "workspace_mail_addresses" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_workspace_mail_addresses_company ON "workspace_mail_addresses";
CREATE POLICY rls_workspace_mail_addresses_company ON "workspace_mail_addresses"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "workspace_mail_addresses" FORCE ROW LEVEL SECURITY;
