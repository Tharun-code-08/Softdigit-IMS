-- Tenant isolation for the two tables owned by a user (#238): saved report
-- filters and barcode print jobs. Each row follows its user, as child rows follow
-- their parent in 20261108150000_rls_child_tables: the users policy applies
-- inside the subquery, so a row is visible or writable only when its user is,
-- that is, inside the user's company, or with explicit unscoped (system) access.
-- barcode_print_jobs.user_id has no foreign key; a row whose user is gone is
-- visible only with system access. FORCE applies the policy to the owner too.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  t text;
  cond text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_saved_filters', 'barcode_print_jobs'] LOOP
    cond := format('(%s OR EXISTS (SELECT 1 FROM users u WHERE u.id = %I.user_id))', unscoped, t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', t);
    EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', t, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
