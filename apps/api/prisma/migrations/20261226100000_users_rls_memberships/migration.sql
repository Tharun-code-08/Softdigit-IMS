-- Multi-workspace accounts, slice 4b: a person is visible to a company when they are its
-- member (active or suspended there), not when their last-used shop sits in it. One account
-- can belong to several companies and is listed in each, and in no other.
--
-- A user is created before their membership (it follows in the same transaction), and an
-- INSERT ... RETURNING must also pass the visibility rule. So a user with NO membership row in
-- the current company is visible through a shop there, as before. Any membership row, even a
-- removed one, takes precedence: a removed member never comes back through their last-used
-- shop.
--
-- Rollback (restores the policy from 20261113120000_reconcile_production_schema):
--   DROP POLICY rls_users_company ON users;
--   CREATE POLICY rls_users_company ON users AS PERMISSIVE FOR ALL USING (
--     current_setting('app.allow_unscoped_access', true) = 'true'
--     OR EXISTS (SELECT 1 FROM shops s WHERE s.id = users.shop_id
--                AND s.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid));

DROP POLICY IF EXISTS rls_users_company ON users;
CREATE POLICY rls_users_company ON users AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.allow_unscoped_access', true) = 'true'
    OR EXISTS (
      SELECT 1 FROM company_memberships m
      WHERE m.user_id = users.id
        AND m.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        AND m.status IN ('ACTIVE', 'SUSPENDED')
    )
    OR (
      NOT EXISTS (
        SELECT 1 FROM company_memberships m
        WHERE m.user_id = users.id
          AND m.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
      )
      AND EXISTS (
        SELECT 1 FROM shops s
        WHERE s.id = users.shop_id
          AND s.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
      )
    )
  );
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
