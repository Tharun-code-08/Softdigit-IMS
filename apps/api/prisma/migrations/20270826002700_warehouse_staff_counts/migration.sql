-- Warehouse staff count stock and ask for goods: stock_count:write and material_request:write. Both open their own routes
-- only, so the role still does not change stores, and approving a count stays with shop:write.
-- A company's own list for this role (system_settings, key role_permissions_v1:company:<id>) gets them too where that list
-- still receives or issues goods. One that was cut down to reading stays so. API keys are left alone.
-- Production gets role permissions from migrations, not the seed, so this mirrors prisma/seed.ts. Data only, idempotent.
-- Rollback: none needed; the code before this knows both names. To take them away all the same:
--   UPDATE roles SET permissions = permissions - 'stock_count:write' - 'material_request:write' WHERE name = 'WAREHOUSE_STAFF';
-- and in the companies' own lists with the role editor.

-- system_settings has row-level security: reach every company's rows for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(t.permission ORDER BY t.permission) AS perms
  FROM roles ro
  JOIN (VALUES ('stock_count:write'), ('material_request:write')) AS t(permission)
    ON NOT ro.permissions ? t.permission
  WHERE ro.name::text = 'WAREHOUSE_STAFF'
    AND jsonb_typeof(ro.permissions) = 'array'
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
             WHEN e.role_name = 'WAREHOUSE_STAFF'
                  AND jsonb_typeof(e.perms) = 'array' AND e.perms ?| ARRAY['goods_receipt:create', 'goods_issue:create']
             THEN e.perms || COALESCE((
               SELECT jsonb_agg(t.permission ORDER BY t.permission)
               FROM (VALUES ('stock_count:write'), ('material_request:write')) AS t(permission)
               WHERE NOT e.perms ? t.permission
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

SELECT set_config('app.allow_unscoped_access', '', false);
