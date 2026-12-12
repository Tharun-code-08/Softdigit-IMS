-- Accounting is now on by default (2026-12-12). A published config version stores every module's
-- switch, so a workspace that published before this keeps accounting off unless it gets a new version.
-- Skipped: a workspace with its own draft row switching accounting off, which someone chose.
-- Versions are immutable, so this adds one; it changes nothing else in the snapshot.
SELECT set_config('app.allow_unscoped_access', 'true', false);

INSERT INTO "config_versions"
  ("id", "company_id", "version", "schema_version", "snapshot", "app_version", "source_version", "change_note", "published_by", "published_at")
SELECT
  gen_random_uuid(),
  v."company_id",
  v."version" + 1,
  v."schema_version",
  jsonb_set(jsonb_set(v."snapshot", '{company,accounting,enabled}', 'true'), '{version}', to_jsonb(v."version" + 1)),
  v."app_version",
  v."version",
  'Accounting is now on by default',
  v."published_by",
  CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT ON ("company_id") * FROM "config_versions" ORDER BY "company_id", "version" DESC
) v
WHERE v."snapshot" #>> '{company,accounting,enabled}' = 'false'
  AND NOT EXISTS (
    SELECT 1 FROM "tenant_module_configs" t
    WHERE t."company_id" = v."company_id" AND t."shop_id" IS NULL AND t."module_key" = 'accounting' AND t."enabled" IS FALSE
  );

SELECT set_config('app.allow_unscoped_access', '', false);
