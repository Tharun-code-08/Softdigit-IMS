-- Feature flags are rows in notification_policies (scope = 'feature-flag'). Writes used
-- to read then create, so concurrent writes could store duplicates and reads returned
-- either one. Keep the most recently written row for each (company, flag), then enforce
-- one row. The index is partial because tenant policies in other scopes may share names,
-- and Prisma's schema cannot express it: it lives only in migrations.
--
-- Rollback: DROP INDEX notification_policies_feature_flag_key; (removed duplicates stay removed)

DO $$
DECLARE
  previous text := current_setting('app.allow_unscoped_access', true);
BEGIN
  -- FORCE RLS applies to this table, so the cleanup needs unscoped access.
  PERFORM set_config('app.allow_unscoped_access', 'true', true);
  DELETE FROM notification_policies older
  USING notification_policies newer
  WHERE older.scope = 'feature-flag'
    AND newer.scope = 'feature-flag'
    AND older.company_id = newer.company_id
    AND older.name = newer.name
    AND (older.updated_at, older.id) < (newer.updated_at, newer.id);
  PERFORM set_config('app.allow_unscoped_access', coalesce(previous, ''), true);
END $$;

CREATE UNIQUE INDEX notification_policies_feature_flag_key
  ON notification_policies (company_id, name)
  WHERE scope = 'feature-flag';
