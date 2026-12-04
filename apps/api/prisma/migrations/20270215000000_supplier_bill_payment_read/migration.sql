-- Supplier bills and supplier payments get their own read permissions (ASVS V8.2.1).
--
-- Until now any role holding shop:read could list and open supplier bills and payments, their PDFs and email
-- history, the payables part of the finance overview, supplier statements and the supplier-outstanding report.
-- That included EMPLOYEE, SALES and VIEWER. Reading them now needs supplier_bill:read / supplier_payment:read.
--
-- Mirrors prisma/seed.ts: every role that holds shop:read today keeps access, except EMPLOYEE, SALES and VIEWER.
-- SHOP_USER is the legacy name for WAREHOUSE_STAFF (users.service maps it there), so it is treated the same.
-- Writes are unchanged (shop:write or billing:write).
--
-- Idempotent: each step only appends a permission where it is missing.
-- Rollback: remove the two permissions from roles, role overrides and api_keys (shop:read then no longer opens
-- these pages either, because the routes ask for the new permissions; revert the code with the data).

-- 1. The shared role rows.
UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(g.perm) AS perms
  FROM roles ro
  CROSS JOIN (VALUES ('supplier_bill:read'), ('supplier_payment:read')) AS g(perm)
  WHERE ro.name::text IN ('OWNER', 'ADMIN', 'INVENTORY_MANAGER', 'PURCHASE_MANAGER', 'WAREHOUSE_STAFF', 'SHOP_USER', 'ACCOUNTANT')
    AND jsonb_typeof(ro.permissions) = 'array'
    AND (ro.permissions ? 'shop:read' OR ro.name::text IN ('OWNER', 'ADMIN'))
    AND NOT ro.permissions ? g.perm
  GROUP BY ro.id
) AS missing
WHERE r.id = missing.id;

-- 2. Companies that edited a role keep their own list (role_permissions_v1 in system_settings, which takes
-- precedence over the shared row). Their edited roles that could read supplier bills before (they hold shop:read)
-- keep that access; EMPLOYEE, SALES and VIEWER are left without it, as in the shared rows. OWNER and ADMIN cannot
-- be edited, so they never appear here.
UPDATE system_settings s
SET value = rebuilt.value,
    updated_at = now()
FROM (
  SELECT st.id,
         jsonb_object_agg(
           e.role_name,
           CASE
             WHEN e.role_name IN ('INVENTORY_MANAGER', 'PURCHASE_MANAGER', 'WAREHOUSE_STAFF', 'SHOP_USER', 'ACCOUNTANT')
               AND jsonb_typeof(e.perms) = 'array'
               AND e.perms ? 'shop:read'
             THEN e.perms
                  || CASE WHEN e.perms ? 'supplier_bill:read' THEN '[]'::jsonb ELSE '["supplier_bill:read"]'::jsonb END
                  || CASE WHEN e.perms ? 'supplier_payment:read' THEN '[]'::jsonb ELSE '["supplier_payment:read"]'::jsonb END
             ELSE e.perms
           END
         ) AS value
  FROM system_settings st
  CROSS JOIN LATERAL jsonb_each(st.value) AS e(role_name, perms)
  WHERE st.key LIKE 'role\_permissions\_v1:company:%'
    AND jsonb_typeof(st.value) = 'object'
  GROUP BY st.id
) AS rebuilt
WHERE s.id = rebuilt.id
  AND s.value IS DISTINCT FROM rebuilt.value;

-- 3. Existing API keys that hold shop:read, so integrations that read supplier bills or payments keep working.
-- A key never does more than its creator may do on each request (narrowPermissions in api-keys.service), so a
-- key made by someone whose role no longer has these permissions still cannot read them.
-- api_keys has forced row-level security; this one statement runs unscoped and the setting is put back after.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE api_keys k
SET permissions = k.permissions
                  || CASE WHEN 'supplier_bill:read' = ANY (k.permissions) THEN ARRAY[]::text[] ELSE ARRAY['supplier_bill:read'] END
                  || CASE WHEN 'supplier_payment:read' = ANY (k.permissions) THEN ARRAY[]::text[] ELSE ARRAY['supplier_payment:read'] END
WHERE 'shop:read' = ANY (k.permissions)
  AND k.revoked_at IS NULL
  AND NOT ('supplier_bill:read' = ANY (k.permissions) AND 'supplier_payment:read' = ANY (k.permissions));

SELECT set_config('app.allow_unscoped_access', '', false);
