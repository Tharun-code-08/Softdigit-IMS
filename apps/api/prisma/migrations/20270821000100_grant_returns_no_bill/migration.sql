-- A customer return without a bill needs its own permission (returns:no_bill): Owner, Admin and Inventory manager.
-- Production gets role permissions from migrations, not the seed, so this mirrors prisma/seed.ts. A company's own
-- list for one of these roles (system_settings, key role_permissions_v1:company:<id>) gets it too where that list
-- may still make returns (shop:write), because an edited list replaces the shared one.
-- Data only, and idempotent. Rollback: none needed; older code ignores permission names it does not know.
UPDATE roles r
SET permissions = r.permissions || '["returns:no_bill"]'::jsonb,
    updated_at = now()
WHERE r.name::text IN ('OWNER', 'ADMIN', 'INVENTORY_MANAGER')
  AND jsonb_typeof(r.permissions) = 'array'
  AND NOT r.permissions ? 'returns:no_bill';

UPDATE system_settings s
SET value = patched.value,
    updated_at = now()
FROM (
  SELECT ss.id,
         jsonb_object_agg(
           e.role_name,
           CASE
             WHEN e.role_name IN ('OWNER', 'ADMIN', 'INVENTORY_MANAGER')
                  AND jsonb_typeof(e.perms) = 'array' AND e.perms ? 'shop:write' AND NOT e.perms ? 'returns:no_bill'
             THEN e.perms || '["returns:no_bill"]'::jsonb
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
