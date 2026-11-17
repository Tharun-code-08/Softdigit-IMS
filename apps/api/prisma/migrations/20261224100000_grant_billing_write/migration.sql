-- Apps plan S9 (decision D4): billing documents without shop:write, and e-way bills
-- on their own. Production gets role permissions from migrations, not the seed, so
-- this mirrors prisma/seed.ts. Idempotent.
--   billing:write   OWNER, ADMIN, ACCOUNTANT
--   eway_bill:write OWNER, ADMIN, ACCOUNTANT, INVENTORY_MANAGER, WAREHOUSE_STAFF, SALES
UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(g.perm) AS perms
  FROM roles ro
  JOIN (VALUES
    ('OWNER', 'billing:write'), ('ADMIN', 'billing:write'), ('ACCOUNTANT', 'billing:write'),
    ('OWNER', 'eway_bill:write'), ('ADMIN', 'eway_bill:write'), ('ACCOUNTANT', 'eway_bill:write'),
    ('INVENTORY_MANAGER', 'eway_bill:write'), ('WAREHOUSE_STAFF', 'eway_bill:write'), ('SALES', 'eway_bill:write')
  ) AS g(role_name, perm) ON g.role_name = ro.name::text
  WHERE jsonb_typeof(ro.permissions) = 'array'
    AND NOT ro.permissions ? g.perm
  GROUP BY ro.id
) AS missing
WHERE r.id = missing.id;
