-- Module partition: Compliance (GST and TDS) gets its own permissions. Whoever holds an
-- accounting permission that opened those pages gets the matching compliance one, so
-- nobody loses a page:
--   accounting:read   -> compliance:read
--   accounting:report -> compliance:report
--   accounting:tax    -> compliance:write
-- in the shared role lists (roles), in each company's own role lists (system_settings,
-- key role_permissions_v1:company:<id>, value { ROLE: [permissions] }) and in API keys.
-- The accounting permissions stay as they are. Production gets role permissions from
-- migrations, not the seed, so this mirrors prisma/seed.ts. Data only, and idempotent.
-- Backup: none needed (adds permission names only).
-- Rollback: none needed; older code ignores permission names it does not know.

-- api_keys has forced row-level security: reach every company's rows for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(t.compliance ORDER BY t.compliance) AS perms
  FROM roles ro
  JOIN (VALUES
    ('accounting:read', 'compliance:read'),
    ('accounting:report', 'compliance:report'),
    ('accounting:tax', 'compliance:write')
  ) AS t(accounting, compliance)
    ON ro.permissions ? t.accounting AND NOT ro.permissions ? t.compliance
  WHERE jsonb_typeof(ro.permissions) = 'array'
  GROUP BY ro.id
) AS missing
WHERE r.id = missing.id;

UPDATE system_settings s
SET value = patched.value,
    updated_at = now()
FROM (
  SELECT ss.id,
         jsonb_object_agg(
           e.role_name,
           CASE
             WHEN jsonb_typeof(e.perms) = 'array' THEN e.perms || COALESCE((
               SELECT jsonb_agg(t.compliance ORDER BY t.compliance)
               FROM (VALUES
                 ('accounting:read', 'compliance:read'),
                 ('accounting:report', 'compliance:report'),
                 ('accounting:tax', 'compliance:write')
               ) AS t(accounting, compliance)
               WHERE e.perms ? t.accounting AND NOT e.perms ? t.compliance
             ), '[]'::jsonb)
             ELSE e.perms
           END
         ) AS value
  FROM system_settings ss
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(ss.value) = 'object' THEN ss.value ELSE '{}'::jsonb END
  ) AS e(role_name, perms)
  WHERE starts_with(ss.key, 'role_permissions_v1:company:')
  GROUP BY ss.id
) AS patched
WHERE s.id = patched.id
  AND s.value IS DISTINCT FROM patched.value;

UPDATE api_keys k
SET permissions = k.permissions || missing.perms
FROM (
  SELECT ak.id, array_agg(t.compliance ORDER BY t.compliance) AS perms
  FROM api_keys ak
  JOIN (VALUES
    ('accounting:read', 'compliance:read'),
    ('accounting:report', 'compliance:report'),
    ('accounting:tax', 'compliance:write')
  ) AS t(accounting, compliance)
    ON t.accounting = ANY (ak.permissions) AND NOT (t.compliance = ANY (ak.permissions))
  GROUP BY ak.id
) AS missing
WHERE k.id = missing.id;

SELECT set_config('app.allow_unscoped_access', '', false);
