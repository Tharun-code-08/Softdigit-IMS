-- Daily store closing sessions (#282) are tenant data with a NOT NULL company_id
-- and shipped without RLS. Same fail-closed policy as the other company tables
-- (#238): visible and writable only in their own company's context, or with
-- explicit system access.
ALTER TABLE "store_closing_sessions" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_store_closing_sessions_company ON "store_closing_sessions";
CREATE POLICY rls_store_closing_sessions_company ON "store_closing_sessions"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "store_closing_sessions" FORCE ROW LEVEL SECURITY;
