-- "Last-used workspace" moves from users.shop_id (and the role_id beside it) to the
-- membership itself, so nothing needs the user row's shop any more. users.shop_id stays
-- for now (written once, when an account is created) and is dropped in a later migration.
SELECT set_config('app.allow_unscoped_access', 'true', false);

ALTER TABLE "company_memberships" ADD COLUMN "last_used_at" TIMESTAMPTZ(6);

-- Each person's current pointer becomes their most recently used membership.
UPDATE "company_memberships" m
SET "last_used_at" = now()
FROM "users" u
JOIN "shops" s ON s."id" = u."shop_id"
WHERE m."user_id" = u."id"
  AND m."company_id" = s."company_id";

-- Open sessions from before sessions carried their company get the company they were
-- working in, so no code has to fall back to the user row.
UPDATE "sessions" se
SET "active_company_id" = s."company_id"
FROM "users" u
JOIN "shops" s ON s."id" = u."shop_id"
WHERE se."user_id" = u."id"
  AND se."active_company_id" IS NULL
  AND se."revoked_at" IS NULL
  AND s."company_id" IS NOT NULL;

-- An invitation without a shop belonged to the company of its inviter's users.shop_id; it now
-- belongs to the companies its inviter is an active member of. Everything else unchanged.
-- Rollback: re-run the user_invitations entry of 20261105140000_rls_nullable_tenant_tables.
DROP POLICY IF EXISTS rls_user_invitations_company ON user_invitations;
CREATE POLICY rls_user_invitations_company ON user_invitations
  USING (
    current_setting('app.allow_unscoped_access', true) = 'true'
    OR EXISTS (SELECT 1 FROM shops s WHERE s.id = user_invitations.shop_id
               AND s.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
    OR (user_invitations.shop_id IS NULL AND EXISTS (
          SELECT 1 FROM company_memberships m
          WHERE m.user_id = user_invitations.invited_by
            AND m.status = 'ACTIVE'
            AND m.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid))
  )
  WITH CHECK (
    current_setting('app.allow_unscoped_access', true) = 'true'
    OR EXISTS (SELECT 1 FROM shops s WHERE s.id = user_invitations.shop_id
               AND s.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
    OR (user_invitations.shop_id IS NULL AND EXISTS (
          SELECT 1 FROM company_memberships m
          WHERE m.user_id = user_invitations.invited_by
            AND m.status = 'ACTIVE'
            AND m.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid))
  );
ALTER TABLE user_invitations FORCE ROW LEVEL SECURITY;
