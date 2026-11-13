-- Support-session evidence must remain immutable after it has been written.
-- The lifecycle table stays mutable (approval, expiry and revocation), while
-- the action ledger permits only reads and inserts, even under a tenant scope.
DROP POLICY IF EXISTS rls_support_session_actions_company ON "support_session_actions";

CREATE POLICY rls_support_session_actions_select ON "support_session_actions"
  FOR SELECT
  USING (
    current_setting('app.allow_unscoped_access', true) = 'true'
    OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid
  );

CREATE POLICY rls_support_session_actions_insert ON "support_session_actions"
  FOR INSERT
  WITH CHECK (
    current_setting('app.allow_unscoped_access', true) = 'true'
    OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid
  );
