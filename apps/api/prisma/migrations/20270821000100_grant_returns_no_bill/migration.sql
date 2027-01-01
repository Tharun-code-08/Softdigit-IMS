-- A customer return without a bill needs its own permission (returns:no_bill): Owner, Admin and Inventory manager.
-- Production gets role permissions from migrations, not the seed, so this mirrors prisma/seed.ts. A company's own
-- list for one of these roles (system_settings, key role_permissions_v1:company:<id>) gets it too where that list
-- may still make returns (shop:write), because an edited list replaces the shared one. An API key that could make
-- returns keeps this too, where its creator now holds it in the key's company.
-- Data only, and idempotent. Rollback: none needed; older code ignores permission names it does not know.

-- system_settings, company_memberships and api_keys have forced row-level security: reach every company's rows
-- for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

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

-- The creator's list is the company's own where it has one, except for the roles a company cannot edit. A key is
-- still narrowed, on every request, to what its creator holds.
UPDATE api_keys k
SET permissions = array_append(k.permissions, 'returns:no_bill')
FROM company_memberships m
JOIN roles r ON r.id = m.role_id
LEFT JOIN system_settings s ON s.key = 'role_permissions_v1:company:' || m.company_id::text
WHERE m.user_id = k.created_by_id
  AND m.company_id = k.company_id
  AND m.status::text = 'ACTIVE'
  AND k.revoked_at IS NULL
  AND (k.expires_at IS NULL OR k.expires_at > now())
  AND 'shop:write' = ANY (k.permissions)
  AND NOT 'returns:no_bill' = ANY (k.permissions)
  AND (CASE
         WHEN r.name::text NOT IN ('OWNER', 'ADMIN', 'STAFF') AND jsonb_typeof(s.value -> r.name::text) = 'array'
           THEN s.value -> r.name::text
         ELSE r.permissions
       END) ? 'returns:no_bill';

SELECT set_config('app.allow_unscoped_access', '', false);
