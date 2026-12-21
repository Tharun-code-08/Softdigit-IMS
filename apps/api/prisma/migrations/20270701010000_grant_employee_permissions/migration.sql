-- HR (employees): new employee:read and employee:write permissions. Whoever holds a broad
-- organisation role gets them, so the staff master is not a dead page for anybody:
--   user:manage          -> employee:read + employee:write (OWNER, ADMIN)
--   accounting:close     -> employee:read (ACCOUNTANT; payroll later reads the pay basics)
--   inventory_lot:manage -> employee:read (INVENTORY_MANAGER; read only, no edits)
-- in the shared role lists (roles), in each company's own role lists (system_settings,
-- key role_permissions_v1:company:<id>, value { ROLE: [permissions] }) and in API keys.
-- Production gets role permissions from migrations, not the seed, so this mirrors
-- prisma/seed.ts. Data only, and idempotent.
-- Rollback: none needed; older code ignores permission names it does not know.

-- system_settings has forced row-level security: reach every company's rows for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(DISTINCT t.perm ORDER BY t.perm) AS perms
  FROM roles ro
  JOIN (VALUES
    ('user:manage', 'employee:read'),
    ('user:manage', 'employee:write'),
    ('accounting:close', 'employee:read'),
    ('inventory_lot:manage', 'employee:read')
  ) AS t(required, perm)
    ON ro.permissions ? t.required AND NOT ro.permissions ? t.perm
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
             WHEN jsonb_typeof(e.perms) = 'array' THEN e.perms || COALESCE(missing.perms, '[]'::jsonb)
             ELSE e.perms
           END
         ) AS value
  FROM system_settings ss
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(ss.value) = 'object' THEN ss.value ELSE '{}'::jsonb END
  ) AS e(role_name, perms)
  JOIN LATERAL (
    SELECT jsonb_agg(DISTINCT t.perm ORDER BY t.perm) AS perms
    FROM (VALUES
      ('user:manage', 'employee:read'),
      ('user:manage', 'employee:write'),
      ('accounting:close', 'employee:read'),
      ('inventory_lot:manage', 'employee:read')
    ) AS t(required, perm)
    WHERE e.perms ? t.required AND NOT e.perms ? t.perm
  ) missing ON true
  WHERE starts_with(ss.key, 'role_permissions_v1:company:')
  GROUP BY ss.id
) AS patched
WHERE s.id = patched.id
  AND s.value IS DISTINCT FROM patched.value;

UPDATE api_keys k
SET permissions = k.permissions || missing.perms
FROM (
  SELECT ak.id, array_agg(DISTINCT t.perm ORDER BY t.perm) AS perms
  FROM api_keys ak
  JOIN (VALUES
    ('user:manage', 'employee:read'),
    ('user:manage', 'employee:write'),
    ('accounting:close', 'employee:read'),
    ('inventory_lot:manage', 'employee:read')
  ) AS t(required, perm)
    ON t.required = ANY (ak.permissions) AND NOT (t.perm = ANY (ak.permissions))
  GROUP BY ak.id
) AS missing
WHERE k.id = missing.id;

SELECT set_config('app.allow_unscoped_access', '', false);
