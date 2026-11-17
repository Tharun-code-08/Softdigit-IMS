-- Multi-workspace accounts, slice 4a: one membership row per person per company, and the
-- session's active company. No behaviour changes: every existing user gets exactly one
-- membership matching users.shop_id / role_id, and requests resolve to the same company,
-- role and shop as before.

-- users and shops have forced row-level security: without this, a migration run as the
-- app role sees no rows and the backfills below would silently do nothing.
SELECT set_config('app.allow_unscoped_access', 'true', false);

CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REMOVED');

CREATE TABLE "company_memberships" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "default_shop_id" UUID,
    "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "invited_by_id" UUID,
    "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "company_memberships_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "company_memberships_user_id_company_id_key" ON "company_memberships"("user_id", "company_id");
CREATE INDEX "company_memberships_company_id_status_idx" ON "company_memberships"("company_id", "status");
ALTER TABLE "company_memberships" ADD CONSTRAINT "company_memberships_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "company_memberships" ADD CONSTRAINT "company_memberships_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "company_memberships" ADD CONSTRAINT "company_memberships_role_id_fkey"
  FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "company_memberships" ADD CONSTRAINT "company_memberships_default_shop_id_fkey"
  FOREIGN KEY ("default_shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: every user whose shop belongs to a company.
INSERT INTO "company_memberships" ("id", "user_id", "company_id", "role_id", "default_shop_id", "status", "joined_at", "created_at", "updated_at")
SELECT gen_random_uuid(), u."id", s."company_id", u."role_id", u."shop_id", 'ACTIVE', u."created_at", now(), now()
FROM "users" u
JOIN "shops" s ON s."id" = u."shop_id"
WHERE s."company_id" IS NOT NULL
ON CONFLICT ("user_id", "company_id") DO NOTHING;

-- Tenant data: a company sees only its own memberships; sign-in reads them with system access.
ALTER TABLE "company_memberships" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_company_memberships_company ON "company_memberships"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "company_memberships" FORCE ROW LEVEL SECURITY;

-- The session's active company (stamped into the access token as `cid`).
ALTER TABLE "sessions" ADD COLUMN "active_company_id" UUID;

-- Transitional (until slice 4b moves every write to memberships): whenever a user's shop or
-- role is written, by any path (app, seed, scripts), the membership for that shop's company
-- follows. A suspended or removed membership is never revived. The user row was already
-- allowed by its own RLS policy; the function reads the shop and writes the membership
-- unscoped for that one statement and restores the previous setting.
CREATE OR REPLACE FUNCTION sync_company_membership() RETURNS trigger AS $$
DECLARE
  previous text := current_setting('app.allow_unscoped_access', true);
  target_company uuid;
BEGIN
  IF NEW."shop_id" IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('app.allow_unscoped_access', 'true', true);
  SELECT "company_id" INTO target_company FROM "shops" WHERE "id" = NEW."shop_id";
  IF target_company IS NOT NULL THEN
    INSERT INTO "company_memberships" ("id", "user_id", "company_id", "role_id", "default_shop_id", "status", "joined_at", "created_at", "updated_at")
    VALUES (gen_random_uuid(), NEW."id", target_company, NEW."role_id", NEW."shop_id", 'ACTIVE', now(), now(), now())
    ON CONFLICT ("user_id", "company_id") DO UPDATE
      SET "role_id" = EXCLUDED."role_id", "default_shop_id" = EXCLUDED."default_shop_id", "updated_at" = now()
      WHERE "company_memberships"."status" = 'ACTIVE';
  END IF;
  PERFORM set_config('app.allow_unscoped_access', COALESCE(previous, ''), true);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_sync_company_membership
  AFTER INSERT OR UPDATE OF "shop_id", "role_id" ON "users"
  FOR EACH ROW EXECUTE FUNCTION sync_company_membership();

-- Re-run of 20261222100000_google_first_onboarding's backfill, which ran without unscoped
-- access: where migrations run as the app role it saw no rows. Idempotent.
UPDATE "users"
SET "onboarding_stage" = 'PLAN', "onboarding_required" = false
WHERE "onboarding_required" = true
  AND "onboarding_stage" IN ('PROFILE', 'COMPANY', 'PLAN');
