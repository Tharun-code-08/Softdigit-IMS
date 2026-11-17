-- Admin split into narrow permissions (apps plan S8b): settings:read, settings:write,
-- roles:manage and security:manage. Production gets role permissions from migrations,
-- not the seed, so this mirrors prisma/seed.ts. OWNER and ADMIN get them; nobody else
-- does by default. Idempotent.
UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(p) AS perms
  FROM roles ro
  CROSS JOIN unnest(ARRAY['settings:read', 'settings:write', 'roles:manage', 'security:manage']) AS p
  WHERE ro.name IN ('OWNER', 'ADMIN')
    AND jsonb_typeof(ro.permissions) = 'array'
    AND NOT ro.permissions ? p
  GROUP BY ro.id
) AS missing
WHERE r.id = missing.id;
