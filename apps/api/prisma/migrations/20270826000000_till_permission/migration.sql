-- Selling at the till gets its own permission, pos:sell, so that a guest house supervisor can bill guests. It opens no
-- totals and no past bills. The Supervisor gets it, also where a company has its own list for that role, and so does
-- whoever already sells with shop:write, so the role editor shows it as on. shop:write still opens the till by itself.
-- Production gets role permissions from migrations, not the seed, so this mirrors prisma/seed.ts. Data only, idempotent.
-- Rollback: none needed; older code ignores permission names it does not know.

-- system_settings has row-level security: reach every company's rows for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE roles r
SET permissions = r.permissions || '["pos:sell"]'::jsonb,
    updated_at = now()
WHERE jsonb_typeof(r.permissions) = 'array'
  AND (r.name::text = 'SUPERVISOR' OR r.permissions ? 'shop:write')
  AND NOT r.permissions ? 'pos:sell';

UPDATE system_settings s
SET value = patched.value,
    updated_at = now()
FROM (
  SELECT ss.id,
         jsonb_object_agg(
           e.role_name,
           CASE
             WHEN jsonb_typeof(e.perms) = 'array' AND (e.role_name = 'SUPERVISOR' OR e.perms ? 'shop:write') AND NOT e.perms ? 'pos:sell'
             THEN e.perms || '["pos:sell"]'::jsonb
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

SELECT set_config('app.allow_unscoped_access', '', false);
